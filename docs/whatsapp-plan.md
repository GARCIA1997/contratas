# Plan: WhatsApp automático para Kredired (Baileys, por fases)

> Documento de traspaso. Léelo completo antes de tocar código. Estado: **planeación aprobada, sin código de WhatsApp todavía.**

---

## 0. Contexto del proyecto

- **Kredired**: app Next.js 14 (App Router) + Prisma + PostgreSQL, PWA con modo offline (Dexie). Lo usan cobradores de préstamos semanales, quincenales y mensuales en México.
- **Repositorio**: `/Users/alejandrogarcia/Development/projects/contratas`. Rama principal `main`. Versión actual en producción: **4.13.0 pendiente de merge** (PR #43, rama `feat/calidad-ignorar`); ver sección 9.
- **Producción**: `kredired.cloud`, VPS 1 vCPU con Docker Compose. El deploy se dispara al hacer merge a `main`.
- **Base de datos local**: `postgresql://devuser@localhost:5432/contratas`. Producción solo se consulta en **solo lectura** por SSH (`deploy@187.127.248.213`).
- **Monitor** (`/monitor`): panel interno solo para el administrador de la plataforma. Acceso por el campo `User.accesoMonitor`. Ya tiene: resumen, errores, actividad, usuarios, negocio y calidad de datos.
- **Idioma**: responder siempre en español.

### Reglas de trabajo del proyecto (obligatorias)

- Nunca `git push` ni merge sin que el usuario lo pida explícitamente en ese momento.
- Cada feature en rama nueva desde `main`. Merge con **merge commit**, no squash. Tag **después** del merge.
- Antes de subir a producción: respaldo con `./deploy/backup-db.sh` y verificarlo con `pg_restore -l`.
- Antes de PR: `npx tsc --noEmit`, `npx next lint` (hay 1 warning previo que no es nuestro) y `npm test`.
- Versión en `package.json`: nuevas funciones → minor (4.x.0); correcciones → patch. Confirmar con el usuario antes de subirla.
- No tocar producción ni correr updates sobre datos reales sin confirmación explícita.
- Commits y PR con la línea `Co-Authored-By` y `🤖 Generated with [Claude Code]`.

---

## 1. Objetivo

Enviar mensajes de WhatsApp **automáticos** (recibos, recordatorios de cuotas, recordatorios a deudores) desde un número propio de cada usuario, usando **Baileys** (librería no oficial que se conecta como dispositivo vinculado mediante QR).

**Riesgo aceptado por el dueño:** WhatsApp puede bloquear el número. Las medidas de la sección 5 reducen ese riesgo; no lo eliminan.

---

## 2. Decisiones confirmadas

| Tema | Decisión |
|---|---|
| Librería | **Baileys** (no oficial). Descartados WhatsApp Web automatizado y API oficial por ahora. |
| Generación del QR | **Solo desde el monitor** (no desde Configuración de usuario). |
| Plantillas | Se usan las **plantillas de mensaje que ya existen en la app**. No se crean borradores nuevos. |
| Límite | **100 mensajes al día por número**, repartidos a lo largo del día, con pausas aleatorias. |
| Horario | **9:00 a 19:00, todos los días** (incluye fines de semana, regla del dueño). |
| Recibos de cobro (abono) | **No automáticos por defecto.** El usuario los envía a mano con un toque, **o** se envían solos al registrar el evento "cobrado", opcional por usuario. |
| Recordatorios (cuotas por vencer, vencidas, deudores) | **Automáticos, opcionales por usuario.** |
| Recibos de entrega (contrata nueva, renovar, unificar) | Manuales por defecto; automáticos opcionales. |
| Número automático | El que se conecta con QR. **Único que envía automáticos.** No editable desde la app. |
| Número manual | Campo de configuración **solo como dato** (desde qué WhatsApp se envía a mano). |
| Aviso de número | Si el número manual **es igual** al automático, la app muestra aviso y exige casilla de confirmación. |
| Dual SIM | Un teléfono con dos cuentas de WhatsApp (Android) o WhatsApp + WhatsApp Business (iPhone). |

---

## 3. Estado actual (fuera del código)

- **Línea eSIM "Automático"** activa en el iPhone 17 Pro del dueño. Con etiqueta "Automático", datos móviles apagados (se usa Wi-Fi).
- **Cuenta de WhatsApp Business** registrada con la eSIM, nombre de negocio "Kredired Automático".
- **Herramientas de WhatsApp Business**: sin automáticas activas (mensaje de bienvenida, ausencia y difusiones apagados). No se configuró nada más, por decisión del dueño.
- **Línea principal** del dueño: sigue predeterminada para llamadas y datos.
- **Pendiente del dueño:** recargar la línea "Automático" antes de su vigencia (si caduca, se pierde el número).

**Advertencia:** la línea "Automático" debe mantenerse activa. Anotar la fecha de vigencia.

---

## 4. Requisitos funcionales

### 4.1 Monitor: sección WhatsApp (solo administrador)

- Tabla por usuario: número, estado (**desconectado / esperando QR / conectado / pausado / bloqueado**), última conexión, mensajes enviados hoy frente al límite de 100, fallos recientes.
- **Generar QR**: solo aquí. El código aparece en pantalla, caduca en pocos segundos y se regenera si caduca.
- **Pausar** y **Desconectar** por usuario. **Paro global** arriba, que detiene todos los envíos.
- **Bitácora** de conexiones, desconexiones, envíos y errores.
- **Alerta** si una sesión no se reconecta en un tiempo definido.

#### Requisito nuevo: mensaje de presentación

Cuando un número se vincule, el monitor debe permitir **generar un mensaje de presentación** para:

- todos los **clientes con contratas activas**, y
- todos los **deudores** con saldo pendiente,

para que sepan **desde qué número van a recibir la información** de ahora en adelante.

**Reglas que debe cumplir:**
- **No es un envío masivo de golpe.** Se manda en lotes diarios, dentro del límite de 100 y del horario. Un usuario con 300 clientes tarda varios días.
- **Requiere confirmación explícita** del administrador antes de empezar, con la lista de destinatarios y el conteo.
- **Respeta opt-out:** quien ya pidió no recibir mensajes queda excluido.
- **Se envía una sola vez** por destinatario (deduplicación).
- Se muestra en la bitácora cuántos se enviaron y cuántos faltan.
- Es un mensaje que el cliente **no pidió**. Por eso es el envío de mayor riesgo del proyecto. Se hace solo después de que la conexión lleve varias semanas estable (ver fases) y, de preferencia, empezando con pocos destinatarios.
- El texto se define en la plantilla de presentación, editable en la pantalla de mensajes automáticos.

**Ejemplo de texto (a validar):**
> Hola {nombre}, le escribimos de {nombreApp}. A partir de hoy recibirá sus recordatorios y comprobantes desde este número. Si no desea recibir mensajes, responda NO y no le volveremos a escribir.

### 4.2 Configuración del usuario: "Habilitar WhatsApp automático"

- Tarjeta en **Configuración**, con interruptor **apagado por defecto**.
- Solo se puede encender si el número automático está **conectado desde el monitor**.
- Al encenderlo: ventana de confirmación que explica el riesgo de bloqueo y pide aceptar con casilla.
- Muestra estado: conectado o no, último envío.

### 4.3 Pantalla "Mensajes automáticos"

Lista de tipos. Al tocar uno, configurar:

| Campo | Descripción |
|---|---|
| Activo | Sí/no |
| Evento que dispara | Ver catálogo abajo |
| Desfase | Ej.: 2 días antes del vencimiento |
| Horario | 9:00–19:00, todos los días (confirmado) |
| Plantilla | Texto existente de la app, con variables |
| Límite diario | Parte de los 100 diarios |
| Vista previa | Con datos de ejemplo |

**Catálogo de tipos:**
- **Contratas:** cuota por vencer (recordatorio), cuota vencida (aviso), recibo de entrega (nueva / renovar / unificar).
- **Cobros:** recibo de abono (manual u opcional automático al registrar "cobrado").
- **Deudores:** recordatorio de abono.
- **Citas:** confirmación y recordatorio del día.
- **Bajo demanda:** estado de cuenta (solo cuando el usuario lo pide).
- **Presentación:** mensaje de presentación (ver 4.1, solo desde el monitor).

### 4.4 Número automático y manual

- Configuración por usuario: **número manual** (campo de texto, solo informativo).
- Si manual = automático → aviso y casilla de confirmación.
- Cada mensaje en la bitácora guarda **desde qué número salió** (automático o manual).

---

## 5. Reglas de envío y seguridad

1. **Desactivado por defecto.** Nada se envía sin que el usuario active el interruptor.
2. **Límite:** 100 mensajes al día por número, repartidos en la ventana horaria con pausas aleatorias (propuesta: entre 30 segundos y 3 minutos).
3. **Horario:** fuera de 9:00–19:00, el mensaje espera (los fines de semana sí envían).
4. **Deduplicación:** clave única por (tipo, destinatario, cuota o contrata). Nunca dos veces el mismo mensaje, aunque el proceso se reinicie.
5. **Opt-out:** si el cliente responde "no", "baja" o "stop", se marca y queda excluido de **todos** los envíos (automáticos y de presentación).
6. **Cancelación:** si la cuota se paga antes del aviso, el recordatorio pendiente se cancela.
7. **Botón de paro:** global y por usuario, corta envíos al instante.
8. **Sin envíos masivos:** nada de listas de difusión ni de enviar a contactos que no tengan relación con el cobro.
9. **Pausa automática:** si WhatsApp responde con error de cuenta restringida o bloqueo, la sesión se pausa y se avisa en el monitor.
10. **Sesión cifrada** en la base de datos, nunca en el repositorio ni en disco sin cifrar.

---

## 6. Arquitectura (planeación)

- **Proceso aparte** (worker) para las conexiones de WhatsApp. Un fallo de conexión no debe tumbar la app web.
- **Sesión persistente en base de datos cifrada**, para sobrevivir a los deploys (que reinician el contenedor).
- **Outbox** (cola de salida): todo mensaje pasa por una tabla con estados `pendiente`, `enviado`, `fallido`, `cancelado`. El worker toma mensajes pendientes dentro de horario y límite.
- **Reconexión** con espera creciente y aviso en el monitor.
- **Recursos**: el VPS es de 1 vCPU. Medir memoria y CPU con **una sola sesión** antes de conectar más.
- Baileys se instala en el **servidor**, no en el iPhone.

### Tablas nuevas previstas

- `CuentaWhatsApp`: ownerId, número automático, estado, sesión cifrada, última conexión, número manual, aceptó riesgo (fecha).
- `MensajeConfig`: ownerId, tipo, activo, evento, desfase, plantilla, límite diario.
- `MensajeSalida` (outbox): id, ownerId, tipo, destinatario, clave de deduplicación, estado, error, número origen, fechas.
- `OptOut`: ownerId, teléfono, fecha.
- `BitacoraWhatsApp`: eventos de conexión y envío.

---

## 7. Fases

| Fase | Qué incluye | Criterio para avanzar |
|---|---|---|
| **0. Planeación** | Este documento | Aprobación del dueño |
| **1. Configuración** (sin WhatsApp) | Tablas, pantalla de mensajes automáticos, interruptor con confirmación, sección WhatsApp del monitor con QR **deshabilitado**. Ningún envío. | Pruebas locales y revisión del dueño |
| **2. Conexión de prueba** | Activar QR desde el monitor con **un solo número** (la línea "Automático"). Sin envíos automáticos. | Dos semanas conectado sin desconexiones ni bloqueos |
| **3. Recibos** | Recibo de abono opcional automático y recibo de entrega, primero al número de prueba y luego a clientes reales, con límite bajo | Sin quejas ni bloqueos |
| **4. Presentación** | Mensaje de presentación a clientes con contratas activas y deudores, en lotes diarios, con confirmación y opt-out | Pocas o ninguna respuesta de "no", sin bloqueos |
| **5. Recordatorios** | Cuotas por vencer, vencidas y deudores, con horario, límites y opt-out | Fallos menores al 2 %, sin bloqueos |
| **6. Más usuarios** | Activar a otros usuarios uno por uno | Monitoreo de cada número |

**Orden crítico:** la presentación (fase 4) va **después** de que la conexión esté estable y **antes** de los recordatorios, para que el cliente ya conozca el número cuando empiecen a llegarle mensajes automáticos.

---

## 8. Riesgos y medidas

| Riesgo | Medida |
|---|---|
| Bloqueo del número | Número dedicado, volumen bajo, opt-out, pausas, sin difusiones |
| Presentación percibida como spam | Lotes diarios, texto claro con opción de no recibir, confirmación previa |
| Cambio de protocolo de WhatsApp | Librería actualizada, alerta en el monitor |
| Reinicio del servidor | Sesión en base de datos y reconexión automática |
| Monto equivocado | Plantillas ya probadas en la app; vista previa |
| Datos personales | Aviso de privacidad, consentimiento y cifrado de sesiones |
| La línea caduca | Recordatorio de vigencia al dueño; alerta en monitor si la sesión se cae por número inactivo |
| Usuario pierde su número | Cuenta bajo su dueño, con aceptación del riesgo registrada |

---

## 9. Pendientes

**Del dueño:**
- Recargar la línea "Automático" antes de su vigencia.
- Confirmar el texto de la plantilla de presentación.
- Decidir si el QR de la fase 2 se activa cuando la fase 1 esté lista.

**Del proyecto antes de empezar la fase 1:**
- Merge del PR #43 (`feat/calidad-ignorar`, versión 4.13.0) a `main`, porque la fase 1 parte de ahí. Requiere respaldo, CI verde, merge, tag y deploy, con confirmación del dueño.
- Crear rama nueva desde `main` actualizado para la fase 1.
- Definir la versión de la fase 1 (propuesta: 4.14.0).

**Puntos a validar en la fase 2:**
- Que la cuenta de WhatsApp Business se pueda vincular como dispositivo con Baileys. Si no funciona, usar la cuenta normal de WhatsApp de la línea "Automático".

---

## 10. Instrucciones para la siguiente conversación

1. Lee este documento completo y `CLAUDE.md` del proyecto.
2. Revisa el estado de git: la fase 1 no debe mezclarse con PR #43 sin confirmarlo con el dueño.
3. Empieza por el **plan de implementación de la fase 1** (archivos, tablas, migración, pruebas) y preséntalo para aprobación **antes** de escribir código.
4. No conectes ni simules conexiones reales a WhatsApp en la fase 1.
5. No hagas envíos de ningún tipo, ni de prueba, sin confirmación explícita.
6. Antes de cualquier merge a `main`: respaldo de producción, CI verde y confirmación del dueño.
7. Responde siempre en español.
