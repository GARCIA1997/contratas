import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { listUsuarios } from "@/lib/services/usuarios";
import { UsuariosPanel } from "@/components/config/usuarios-panel";

export const dynamic = "force-dynamic";

export default async function UsuariosPage() {
  const user = await requireUser();
  if (user.rol !== "ADMIN") redirect("/config");

  const usuarios = await listUsuarios(user.ownerId);

  return (
    <div className="space-y-4 md:max-w-xl">
      <UsuariosPanel
        usuarios={usuarios}
        actorId={user.id}
        spaceOwnerId={user.ownerId}
      />
    </div>
  );
}
