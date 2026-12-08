import { Fragment } from "react";

import { REQUEST_TYPES, STARTER_TEMPLATES, type FormTemplate, type RequestType } from "@/modules/paperwork";
import { CommandButton } from "@/ui/command-button";
import { Badge, Card } from "@/ui/primitives";
import { SimpleForm } from "@/ui/simple-form";

const TYPE_NAMES: Record<RequestType, string> = {
  pet: "Pets",
  sublet: "Subletting",
  guest: "Long-stay guests",
  alteration: "Changes to the home",
};

/**
 * The forms tenants sign when they ask for something the lease says needs the
 * owner's OK. The assistant prepares the form link; the owner approves every
 * send and every request.
 */
export function PaperworkCard({
  workspaceId,
  propertyId,
  templates,
  language,
  editable,
}: {
  workspaceId: string;
  propertyId: string;
  templates: FormTemplate[];
  language: "en" | "es";
  editable: boolean;
}) {
  const url = `/api/v1/workspaces/${workspaceId}/properties/${propertyId}/form-templates`;
  return (
    <Card title="Tenant paperwork">
      <p className="faint">
        When a tenant asks for something your lease says needs your OK, the assistant asks you first. If you have a form for it, the assistant prepares the
        link and you approve the text before it goes out. You approve or decline every signed request.
      </p>
      <dl className="facts">
        {REQUEST_TYPES.map((type) => {
          const t = templates.find((x) => x.requestType === type);
          const starter = STARTER_TEMPLATES[type][t?.language ?? language];
          return (
            <Fragment key={type}>
              <dt>{TYPE_NAMES[type]}</dt>
              <dd>
                {t ? (
                  <>
                    <Badge tone="success">Form ready</Badge> {t.title} <span className="faint">(version {t.templateVersion})</span>
                  </>
                ) : (
                  <>
                    <Badge>No form</Badge> <span className="faint">You can still approve or decline these requests directly.</span>
                  </>
                )}
                {editable && (
                  <>
                    {!t && (
                      <div className="row">
                        <CommandButton
                          url={url}
                          body={{ requestType: type, language }}
                          label="Use the starter form"
                          tone="secondary"
                          confirm={`Publish "${starter.title}" with the starter wording? Tenants will sign exactly this text. You can edit it first under "Edit the form".`}
                        />
                      </div>
                    )}
                    <details>
                      <summary>{t ? "Edit the form" : "Edit the form first"}</summary>
                      <SimpleForm
                        url={url}
                        submitLabel={t ? "Publish new version" : "Publish"}
                        extra={{ requestType: type, language: t?.language ?? language }}
                        note={
                          <p className="faint">
                            Tenants sign exactly this text. Publishing makes a new version; forms already signed keep the words they signed.
                          </p>
                        }
                        fields={[
                          { name: "title", label: "Title", defaultValue: t?.title ?? starter.title, required: true },
                          { name: "agreement", label: "Agreement", type: "textarea", rows: 12, defaultValue: t?.agreement ?? starter.agreement, required: true },
                        ]}
                      />
                    </details>
                  </>
                )}
              </dd>
            </Fragment>
          );
        })}
      </dl>
    </Card>
  );
}
