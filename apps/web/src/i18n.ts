import { useEffect, useState } from "react";

export type Locale = "pt-BR" | "en-US" | "es-ES";

const messages: Record<Locale, Record<string, string>> = {
  "pt-BR": {
    "app.name": "Lume Workspace",
    "nav.home": "Início",
    "nav.search": "Buscar",
    "nav.inbox": "Inbox",
    "nav.calendar": "Calendário",
    "nav.templates": "Templates",
    "nav.automations": "Automações",
    "nav.ai": "Lume IA",
    "nav.trash": "Lixeira",
    "nav.settings": "Configurações",
    "nav.admin": "Admin & Segurança",
    "nav.developers": "Desenvolvedores",
    "nav.newPage": "Nova página",
    "nav.settingsShort": "Config.",
    "nav.logout": "Sair",
    "common.save": "Salvar",
    "common.cancel": "Cancelar",
    "common.delete": "Excluir",
    "common.create": "Criar",
    "common.open": "Abrir",
    "common.close": "Fechar",
    "common.loading": "Carregando…",
    "common.error": "Algo deu errado",
    "common.retry": "Tentar novamente",
    "common.confirm": "Confirmar",
    "common.edit": "Editar",
    "common.copy": "Copiar",
    "common.copied": "Copiado!",
    "common.add": "Adicionar",
    "common.search": "Buscar",
    "common.name": "Nome",
    "common.email": "E-mail",
    "common.role": "Papel",
    "common.actions": "Ações",
    "common.empty": "Nada por aqui ainda.",
    "common.invite": "Convidar",
    "common.export": "Exportar",
    "common.import": "Importar",
    "common.share": "Compartilhar",
    "common.comments": "Comentários",
    "common.history": "Histórico",
    "common.ai": "IA",
    "common.free": "Gratuito e open source",
    "common.plan": "Edição open source — todos os recursos liberados",
    "auth.login": "Entrar",
    "auth.register": "Criar conta",
    "auth.email": "E-mail",
    "auth.password": "Senha",
    "auth.name": "Nome",
    "auth.forgot": "Esqueci a senha",
    "auth.haveAccount": "Já tenho conta",
    "auth.noAccount": "Criar uma conta gratuita",
    "home.title": "Início",
    "home.recent": "Recentes",
    "home.favorites": "Favoritos",
    "home.pages": "Páginas",
    "home.newPage": "Criar página",
    "search.title": "Busca e Command Search",
    "search.placeholder": "Buscar páginas, databases, registros…",
    "search.commands": "Comandos",
    "editor.untitled": "Sem título",
    "editor.addBlock": "Digite '/' para comandos",
    "editor.saving": "Salvando…",
    "editor.saved": "Salvo",
    "editor.offline": "Offline — alterações na fila",
    "editor.sync": "Sincronizar fila",
    "editor.locked": "Página bloqueada",
    "db.newRecord": "Novo registro",
    "db.newProperty": "Nova propriedade",
    "db.newView": "Nova view",
    "db.allRecords": "Todos",
    "inbox.title": "Inbox e atividade",
    "calendar.title": "Calendário",
    "templates.title": "Templates",
    "automations.title": "Automações",
    "ai.title": "Lume IA",
    "settings.title": "Configurações",
    "admin.title": "Administração & Segurança",
    "developers.title": "Plataforma de desenvolvedores",
    "locale.label": "Idioma",
    "theme.label": "Tema",
    "theme.light": "Claro",
    "theme.dark": "Escuro",
    "theme.system": "Sistema",
    "contrast.label": "Alto contraste",
  },
  "en-US": {
    "app.name": "Lume Workspace",
    "nav.home": "Home",
    "nav.search": "Search",
    "nav.inbox": "Inbox",
    "nav.calendar": "Calendar",
    "nav.templates": "Templates",
    "nav.automations": "Automations",
    "nav.ai": "Lume AI",
    "nav.trash": "Trash",
    "nav.settings": "Settings",
    "nav.admin": "Admin & Security",
    "nav.developers": "Developers",
    "nav.newPage": "New page",
    "nav.settingsShort": "Settings",
    "nav.logout": "Sign out",
    "common.save": "Save",
    "common.cancel": "Cancel",
    "common.delete": "Delete",
    "common.create": "Create",
    "common.open": "Open",
    "common.close": "Close",
    "common.loading": "Loading…",
    "common.error": "Something went wrong",
    "common.retry": "Retry",
    "common.confirm": "Confirm",
    "common.edit": "Edit",
    "common.copy": "Copy",
    "common.copied": "Copied!",
    "common.add": "Add",
    "common.search": "Search",
    "common.name": "Name",
    "common.email": "Email",
    "common.role": "Role",
    "common.actions": "Actions",
    "common.empty": "Nothing here yet.",
    "common.invite": "Invite",
    "common.export": "Export",
    "common.import": "Import",
    "common.share": "Share",
    "common.comments": "Comments",
    "common.history": "History",
    "common.ai": "AI",
    "common.free": "Free and open source",
    "common.plan": "Open source edition — every feature unlocked",
    "auth.login": "Sign in",
    "auth.register": "Create account",
    "auth.email": "Email",
    "auth.password": "Password",
    "auth.name": "Name",
    "auth.forgot": "Forgot password",
    "auth.haveAccount": "I already have an account",
    "auth.noAccount": "Create a free account",
    "home.title": "Home",
    "home.recent": "Recent",
    "home.favorites": "Favorites",
    "home.pages": "Pages",
    "home.newPage": "Create page",
    "search.title": "Search and Command Search",
    "search.placeholder": "Search pages, databases, records…",
    "search.commands": "Commands",
    "editor.untitled": "Untitled",
    "editor.addBlock": "Type '/' for commands",
    "editor.saving": "Saving…",
    "editor.saved": "Saved",
    "editor.offline": "Offline — changes queued",
    "editor.sync": "Sync queue",
    "editor.locked": "Page locked",
    "db.newRecord": "New record",
    "db.newProperty": "New property",
    "db.newView": "New view",
    "db.allRecords": "All",
    "inbox.title": "Inbox and activity",
    "calendar.title": "Calendar",
    "templates.title": "Templates",
    "automations.title": "Automations",
    "ai.title": "Lume AI",
    "settings.title": "Settings",
    "admin.title": "Administration & Security",
    "developers.title": "Developer platform",
    "locale.label": "Language",
    "theme.label": "Theme",
    "theme.light": "Light",
    "theme.dark": "Dark",
    "theme.system": "System",
    "contrast.label": "High contrast",
  },
  "es-ES": {},
};
messages["es-ES"] = { ...messages["pt-BR"] };

const LOCALE_KEY = "lume_locale";
let currentLocale: Locale = (localStorage.getItem(LOCALE_KEY) as Locale) || "pt-BR";
if (!messages[currentLocale]) currentLocale = "pt-BR";

export function getLocale(): Locale {
  return currentLocale;
}

export function setLocale(locale: Locale): void {
  currentLocale = locale;
  localStorage.setItem(LOCALE_KEY, locale);
  document.documentElement.lang = locale;
  window.dispatchEvent(new Event("lume:locale"));
}

export function t(key: string, vars?: Record<string, string | number>): string {
  let value = messages[currentLocale][key] ?? messages["pt-BR"][key] ?? key;
  if (vars) {
    for (const [name, replacement] of Object.entries(vars)) value = value.replace(`{${name}}`, String(replacement));
  }
  return value;
}

export function useLocale(): {
  locale: Locale;
  t: typeof t;
  changeLocale: (locale: Locale) => void;
} {
  const [locale, setLocaleState] = useState<Locale>(currentLocale);
  useEffect(() => {
    const update = () => setLocaleState(currentLocale);
    window.addEventListener("lume:locale", update);
    return () => window.removeEventListener("lume:locale", update);
  }, []);
  return {
    locale,
    t,
    changeLocale: (next: Locale) => {
      setLocale(next);
      setLocaleState(next);
    },
  };
}

export function formatDate(
  value: string | Date | null | undefined,
  locale: Locale = currentLocale,
  options?: Intl.DateTimeFormatOptions,
): string {
  if (!value) return "—";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(locale, options ?? { dateStyle: "medium", timeStyle: "short" }).format(date);
}
