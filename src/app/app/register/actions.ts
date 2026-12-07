"use server";

import { redirect } from "next/navigation";
import { supabaseSSR } from "@/lib/supabase/ssr";

export async function registerAction(formData: FormData) {
  const workspaceName = String(formData.get("workspace_name") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  if (workspaceName.length < 2) {
    redirect(`/app/register?e=${encodeURIComponent("Informe o nome da sua organização (mínimo 2 caracteres).")}`);
  }
  if (!email || !email.includes("@")) {
    redirect(`/app/register?e=${encodeURIComponent("Informe um e-mail válido.")}`);
  }
  if (password.length < 6) {
    redirect(`/app/register?e=${encodeURIComponent("A senha deve ter pelo menos 6 caracteres.")}`);
  }

  const sb = await supabaseSSR();
  const { data, error } = await sb.auth.signUp({
    email,
    password,
    options: {
      data: {
        workspace_name: workspaceName,
      },
    },
  });

  if (error) {
    redirect(`/app/register?e=${encodeURIComponent(error.message)}`);
  }

  // Se a instância exigir confirmação de e-mail antes de abrir sessão
  if (!data.session) {
    redirect("/app/register?ok=1");
  }

  // Cria a organização imediatamente na mesma sessão para ir direto ao painel
  const { error: wsErr } = await sb.rpc("create_workspace", {
    p_name: workspaceName,
  });

  if (wsErr) {
    redirect(`/app/onboarding?e=${encodeURIComponent(wsErr.message)}`);
  }

  redirect("/app/raffles");
}
