"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { EnlaceCierre } from "@/components/enlace-cierre";
import { BarraGuardar } from "@/components/formularios/barra-guardar";
import { Campo } from "@/components/formularios/campo";
import { Formulario, Seccion } from "@/components/formularios/formulario";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuthClaims } from "@/lib/offline/use-auth-claims";
import { syncAll } from "@/lib/offline/sync";
import { guardarOperacion } from "@/lib/offline/guardar";
import { mensajeDeError } from "@/lib/offline/conexion";
import { useIdempotencia } from "@/lib/offline/use-idempotencia";
import { rutas } from "@/lib/rutas";
import { useErrores } from "@/lib/use-errores";
import { soloErrores } from "@/lib/validar-captura";
import { useCerrarHacia } from "@/lib/use-navegacion";
import { verificarClienteNuevo, type Verificacion } from "@/lib/offline/verificar-cliente";
import { AvisoClienteExistente } from "@/components/clientes/aviso-cliente-existente";
import { PresentacionCliente } from "@/components/clientes/presentacion-cliente";
import { CheckCircle2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

export type ClienteInicial = {
  id: string;
  nombre: string;
  telefono: string | null;
  direccion: string | null;
  referencia: string | null;
  notas: string | null;
};

export function ClienteForm({ inicial }: { inicial?: ClienteInicial }) {
  const router = useRouter();
  const cerrarHacia = useCerrarHacia();
  const claims = useAuthClaims();
  const idem = useIdempotencia();
  const editando = !!inicial;

  const [nombre, setNombre] = useState(inicial?.nombre ?? "");
  const [telefono, setTelefono] = useState(inicial?.telefono ?? "");
  const [direccion, setDireccion] = useState(inicial?.direccion ?? "");
  const [referencia, setReferencia] = useState(inicial?.referencia ?? "");
  const [notas, setNotas] = useState(inicial?.notas ?? "");
  const { errores, mostrar, limpiar } = useErrores();
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [aviso, setAviso] = useState<Exclude<Verificacion, { tipo: "nuevo" }> | null>(null);
  // Alta recién hecha: antes de ir al cliente se ofrece el mensaje de presentación.
  const [creado, setCreado] = useState<{ id: string; nombre: string; telefono: string | null } | null>(null);
  // Candado síncrono: dos toques seguidos en "Crear" llegaban a disparar dos
  // altas antes de que el botón se deshabilitara (el estado tarda un render).
  const enCurso = useRef(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (mostrar(soloErrores({ nombre: !nombre.trim() && "Escribe el nombre" }))) return;
    await guardar(false);
  }

  async function guardar(yaRevisado: boolean) {
    if (enCurso.current) return;
    enCurso.current = true;
    setGuardando(true);
    setAviso(null);

    // Antes de dar de alta: ¿ya existe? (teléfono, cola y servidor).
    const ownerIdRevision = claims.ready ? claims.ownerId : null;
    if (!editando && !yaRevisado && ownerIdRevision) {
      const v = await verificarClienteNuevo(ownerIdRevision, { nombre: nombre.trim(), telefono });
      if (v.tipo !== "nuevo") {
        setAviso(v);
        setGuardando(false);
        enCurso.current = false;
        return;
      }
    }

    const datos = {
      nombre: nombre.trim(),
      telefono: telefono.trim() || null,
      direccion: direccion.trim() || null,
      referencia: referencia.trim() || null,
      notas: notas.trim() || null,
    };

    // Sin señal se encola y se aplica de una vez en la caché local: dar de
    // alta a alguien en la puerta de su casa es justo lo que se hace en
    // campo, y hasta ahora era de lo poco que exigía internet.
    const ownerId = claims.ready ? claims.ownerId : null;
    // Id generado aquí también con señal: si la petición se cae a medio
    // camino y pasa a la cola, el servidor reconoce el alta en vez de
    // duplicarla (ver guardar.ts).
    const id = editando ? inicial!.id : crypto.randomUUID();
    try {
      const r = await guardarOperacion({
        ownerId,
        clave: idem.clave(),
        lote: [
          editando
            ? { type: "cliente.editar", payload: { clienteId: id, input: datos } }
            : { type: "cliente.crear", payload: { id, ownerId, ...datos } },
        ],
      });
      idem.confirmado();
      if (r.enServidor && ownerId) await syncAll(ownerId, { forzar: true });
      if (!editando) {
        setCreado({ id, nombre: datos.nombre, telefono: datos.telefono });
        return;
      }
      await cerrarHacia(rutas.cliente(id));
      if (r.enServidor) router.refresh();
    } catch (e) {
      setError(mensajeDeError(e));
    } finally {
      setGuardando(false);
      enCurso.current = false;
    }
  }

  if (creado) {
    return (
      <div className="space-y-4 md:max-w-xl">
        <Card className="border-pagado/30">
          <CardContent className="flex flex-col items-center gap-2 p-5 text-center">
            <CheckCircle2 className="size-10 text-pagado" />
            <h2 className="text-lg font-semibold">Cliente registrado</h2>
            <p className="text-sm text-muted-foreground">{creado.nombre}</p>
          </CardContent>
        </Card>
        <PresentacionCliente cliente={creado} />
        <Button variant="outline" className="w-full" asChild>
          <EnlaceCierre href={rutas.cliente(creado.id)}>Ver el cliente</EnlaceCierre>
        </Button>
        <Button variant="ghost" className="w-full" asChild>
          <EnlaceCierre href={`/contratas/nueva?clienteId=${creado.id}`}>Entregarle una contrata</EnlaceCierre>
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4 md:max-w-xl">
      <Formulario onSubmit={onSubmit} onCampo={limpiar}>
        <Seccion titulo="Contacto">
          <Campo id="nombre" label="Nombre" error={errores.nombre}>
            <Input id="nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre y apellido" />
          </Campo>
          <Campo id="telefono" label="Teléfono">
            <Input id="telefono" type="tel" value={telefono} onChange={(e) => setTelefono(e.target.value)} placeholder="Para enviar recibos por WhatsApp" />
          </Campo>
        </Seccion>

        <Seccion titulo="Ubicación y referencia">
          <Campo id="direccion" label="Dirección">
            <Input id="direccion" value={direccion} onChange={(e) => setDireccion(e.target.value)} placeholder="Opcional" />
          </Campo>
          <Campo id="referencia" label="Referencia o aval">
            <Input id="referencia" value={referencia} onChange={(e) => setReferencia(e.target.value)} placeholder="Nombre y teléfono (opcional)" />
          </Campo>
          <Campo id="notas" label="Notas">
            <Input id="notas" value={notas} onChange={(e) => setNotas(e.target.value)} placeholder="Opcional" />
          </Campo>
        </Seccion>

        {aviso && claims.ready && claims.ownerId && (
          <AvisoClienteExistente
            ownerId={claims.ownerId}
            verificacion={aviso}
            onRegistrarDeTodos={() => void guardar(true)}
            onCancelar={() => setAviso(null)}
          />
        )}
        <BarraGuardar
          texto={editando ? "Guardar cambios" : "Crear cliente"}
          guardando={guardando}
          disabled={!!aviso}
          error={error}
        />
      </Formulario>
    </div>
  );
}
