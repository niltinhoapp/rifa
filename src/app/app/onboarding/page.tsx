import { redirect } from "next/navigation";
import { getActiveWorkspace } from "@/lib/workspace";
import { createWorkspaceAction } from "./actions";

export default async function OnboardingPage(props: any) {
  const { user, workspace } = await getActiveWorkspace();
  if (!user) redirect("/app/login");
  if (workspace) redirect("/app/raffles");

  const searchParams = await props.searchParams;
  const err = searchParams?.e ? decodeURIComponent(searchParams.e) : null;
  const defaultName =
    typeof user.user_metadata?.workspace_name === "string" &&
    user.user_metadata.workspace_name.trim().length >= 2
      ? user.user_metadata.workspace_name.trim()
      : "Minha Organização";

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-6">
      <form
        action={createWorkspaceAction}
        className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6 space-y-4"
      >
        <div>
          <h1 className="text-xl font-bold">Configurar sua organização</h1>
          <p className="text-sm text-zinc-400 mt-1">
            Escolha o nome que identificará o seu painel de rifas.
          </p>
        </div>

        {err && (
          <div className="text-sm rounded-xl border border-rose-800/60 bg-rose-900/20 p-3 text-rose-200">
            {err}
          </div>
        )}

        <div>
          <label htmlFor="org-name" className="text-xs text-zinc-400">
            Nome da organização
          </label>
          <input
            id="org-name"
            name="name"
            required
            minLength={2}
            placeholder="Nome da organização"
            className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm outline-none focus:border-emerald-500"
            defaultValue={defaultName}
          />
        </div>

        <button className="w-full rounded-xl bg-emerald-500 hover:bg-emerald-400 px-4 py-3 text-sm font-bold text-zinc-950 transition">
          Criar e entrar no painel
        </button>
      </form>
    </main>
  );
}
