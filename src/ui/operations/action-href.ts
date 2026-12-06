import type { RequiredAction } from "@/modules/cases";

/** Where the owner acts on a required action. */
export function actionHref(workspaceId: string, a: RequiredAction): string {
  const base = `/w/${workspaceId}`;
  switch (a.link.section) {
    case "tenancies":
      return a.link.id ? `${base}/tenancies/${a.link.id}` : `${base}/tenancies`;
    case "finances":
      return a.link.id ? `${base}/finances/${a.link.id}` : `${base}/finances`;
    case "maintenance":
      return a.link.id ? `${base}/maintenance/${a.link.id}` : `${base}/maintenance`;
    case "inbox":
      return `${base}/inbox`;
    case "documents":
      return `${base}/documents`;
    default:
      return base;
  }
}
