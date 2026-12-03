
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "assets": {
                  Row: {
                    "category": string,"condition": string,"created_at": string,"created_by": string | null,"description": string | null,"id": string,"installed_on": string | null,"label": string,"manufacturer": string | null,"model": string | null,"property_id": string,"space_id": string | null,"status": string,"updated_at": string,"updated_by": string | null,"version": number,"warranty_expires_on": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "category": string,"condition"?: string,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"id"?: string,"installed_on"?: string | null,"label": string,"manufacturer"?: string | null,"model"?: string | null,"property_id": string,"space_id"?: string | null,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"warranty_expires_on"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "category"?: string,"condition"?: string,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"id"?: string,"installed_on"?: string | null,"label"?: string,"manufacturer"?: string | null,"model"?: string | null,"property_id"?: string,"space_id"?: string | null,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"warranty_expires_on"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "assets_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "assets_space_fkey"
      columns: ["workspace_id","property_id","space_id"]
isOneToOne: false
      referencedRelation: "spaces"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"audit_events": {
                  Row: {
                    "actor_kind": string,"actor_user_id": string | null,"correlation_id": string,"entity_id": string,"entity_type": string,"entity_version": number | null,"event_type": string,"id": string,"occurred_at": string,"property_id": string | null,"safe_metadata": NonNullable<Json>,"seq": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_kind": string,"actor_user_id"?: string | null,"correlation_id": string,"entity_id": string,"entity_type": string,"entity_version"?: number | null,"event_type": string,"id"?: string,"occurred_at"?: string,"property_id"?: string | null,"safe_metadata"?: NonNullable<Json>,"seq"?: never,"workspace_id": string
                  }
                  Update: {
                    "actor_kind"?: string,"actor_user_id"?: string | null,"correlation_id"?: string,"entity_id"?: string,"entity_type"?: string,"entity_version"?: number | null,"event_type"?: string,"id"?: string,"occurred_at"?: string,"property_id"?: string | null,"safe_metadata"?: NonNullable<Json>,"seq"?: never,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_events_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "audit_events_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"authority_versions": {
                  Row: {
                    "created_at": string,"created_by": string | null,"effective_from": string,"effective_to": string | null,"evidence_document_id": string | null,"id": string,"mode": string,"note": string | null,"permitted_actions": (string)[],"property_id": string,"supersedes_id": string | null,"verification_status": string,"version_no": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"effective_from": string,"effective_to"?: string | null,"evidence_document_id"?: string | null,"id"?: string,"mode": string,"note"?: string | null,"permitted_actions"?: (string)[],"property_id": string,"supersedes_id"?: string | null,"verification_status"?: string,"version_no": number,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"effective_from"?: string,"effective_to"?: string | null,"evidence_document_id"?: string | null,"id"?: string,"mode"?: string,"note"?: string | null,"permitted_actions"?: (string)[],"property_id"?: string,"supersedes_id"?: string | null,"verification_status"?: string,"version_no"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "authority_versions_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "authority_versions_supersedes_fkey"
      columns: ["workspace_id","property_id","supersedes_id"]
isOneToOne: false
      referencedRelation: "authority_versions"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"parties": {
                  Row: {
                    "created_at": string,"created_by": string | null,"display_name": string,"id": string,"kind": string,"status": string,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"display_name": string,"id"?: string,"kind": string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"display_name"?: string,"id"?: string,"kind"?: string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "parties_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"properties": {
                  Row: {
                    "address_line1": string | null,"address_line2": string | null,"country_code": string | null,"created_at": string,"created_by": string | null,"currency": string,"external_actions_enabled": boolean,"id": string,"jurisdiction_code": string,"label": string,"locality": string | null,"management_mode": string,"postal_code": string | null,"region": string | null,"status": string,"timezone": string,"updated_at": string,"updated_by": string | null,"usage_mode": string,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address_line1"?: string | null,"address_line2"?: string | null,"country_code"?: string | null,"created_at"?: string,"created_by"?: string | null,"currency": string,"external_actions_enabled"?: boolean,"id"?: string,"jurisdiction_code": string,"label": string,"locality"?: string | null,"management_mode"?: string,"postal_code"?: string | null,"region"?: string | null,"status"?: string,"timezone": string,"updated_at"?: string,"updated_by"?: string | null,"usage_mode"?: string,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "address_line1"?: string | null,"address_line2"?: string | null,"country_code"?: string | null,"created_at"?: string,"created_by"?: string | null,"currency"?: string,"external_actions_enabled"?: boolean,"id"?: string,"jurisdiction_code"?: string,"label"?: string,"locality"?: string | null,"management_mode"?: string,"postal_code"?: string | null,"region"?: string | null,"status"?: string,"timezone"?: string,"updated_at"?: string,"updated_by"?: string | null,"usage_mode"?: string,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "properties_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"property_parties": {
                  Row: {
                    "created_at": string,"created_by": string | null,"effective_from": string | null,"effective_to": string | null,"id": string,"party_id": string,"property_id": string,"role": string,"status": string,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"effective_from"?: string | null,"effective_to"?: string | null,"id"?: string,"party_id": string,"property_id": string,"role": string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"effective_from"?: string | null,"effective_to"?: string | null,"id"?: string,"party_id"?: string,"property_id"?: string,"role"?: string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "property_parties_party_fkey"
      columns: ["workspace_id","party_id"]
isOneToOne: false
      referencedRelation: "parties"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "property_parties_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"spaces": {
                  Row: {
                    "access_class": string,"created_at": string,"created_by": string | null,"description": string | null,"id": string,"kind": string,"label": string,"parent_space_id": string | null,"property_id": string,"sort_order": number,"status": string,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "access_class"?: string,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"id"?: string,"kind": string,"label": string,"parent_space_id"?: string | null,"property_id": string,"sort_order"?: number,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "access_class"?: string,"created_at"?: string,"created_by"?: string | null,"description"?: string | null,"id"?: string,"kind"?: string,"label"?: string,"parent_space_id"?: string | null,"property_id"?: string,"sort_order"?: number,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "spaces_parent_fkey"
      columns: ["workspace_id","property_id","parent_space_id"]
isOneToOne: false
      referencedRelation: "spaces"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "spaces_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"workspace_memberships": {
                  Row: {
                    "created_at": string,"created_by": string | null,"display_name": string,"id": string,"invited_at": string,"invited_by": string | null,"joined_at": string | null,"revoked_at": string | null,"revoked_by": string | null,"role": string,"status": string,"updated_at": string,"updated_by": string | null,"user_id": string,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"display_name": string,"id"?: string,"invited_at"?: string,"invited_by"?: string | null,"joined_at"?: string | null,"revoked_at"?: string | null,"revoked_by"?: string | null,"role": string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"user_id": string,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"display_name"?: string,"id"?: string,"invited_at"?: string,"invited_by"?: string | null,"joined_at"?: string | null,"revoked_at"?: string | null,"revoked_by"?: string | null,"role"?: string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"user_id"?: string,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "workspace_memberships_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"workspaces": {
                  Row: {
                    "created_at": string,"created_by": string | null,"data_classification": string,"id": string,"name": string,"slug": string,"status": string,"updated_at": string,"updated_by": string | null,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"data_classification"?: string,"id"?: string,"name": string,"slug": string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"data_classification"?: string,"id"?: string,"name"?: string,"slug"?: string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number
                  }
                  Relationships: [
                    
                  ]
                }
          }
          Views: {
            "activity_events": {
                  Row: {
                    "actor_display_name": string | null,"actor_kind": string,"actor_user_id": string | null,"correlation_id": string,"entity_id": string,"entity_label": string | null,"entity_type": string,"entity_version": number | null,"event_type": string,"id": string,"occurred_at": string,"property_id": string | null,"safe_metadata": NonNullable<Json>,"seq": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "audit_events_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "audit_events_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Functions: {
            "admin_create_workspace":
{ Args: { "p_data_classification"?: string,"p_name": string,"p_slug": string }; Returns: {
              "created_at": string,
"created_by": string | null,
"data_classification": string,
"id": string,
"name": string,
"slug": string,
"status": string,
"updated_at": string,
"updated_by": string | null,
"version": number
            }
                          SetofOptions: {
        from: "*"
        to: "workspaces"
        isOneToOne: true
        isSetofReturn: false
      } },
"admin_grant_membership":
{ Args: { "p_display_name": string,"p_role": string,"p_user_id": string,"p_workspace_id": string }; Returns: {
              "created_at": string,
"created_by": string | null,
"display_name": string,
"id": string,
"invited_at": string,
"invited_by": string | null,
"joined_at": string | null,
"revoked_at": string | null,
"revoked_by": string | null,
"role": string,
"status": string,
"updated_at": string,
"updated_by": string | null,
"user_id": string,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "workspace_memberships"
        isOneToOne: true
        isSetofReturn: false
      } },
"admin_revoke_membership":
{ Args: { "p_user_id": string,"p_workspace_id": string }; Returns: {
              "created_at": string,
"created_by": string | null,
"display_name": string,
"id": string,
"invited_at": string,
"invited_by": string | null,
"joined_at": string | null,
"revoked_at": string | null,
"revoked_by": string | null,
"role": string,
"status": string,
"updated_at": string,
"updated_by": string | null,
"user_id": string,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "workspace_memberships"
        isOneToOne: true
        isSetofReturn: false
      } },
"change_membership_role":
{ Args: { "p_correlation_id"?: string,"p_expected_version": number,"p_membership_id": string,"p_role": string }; Returns: {
              "created_at": string,
"created_by": string | null,
"display_name": string,
"id": string,
"invited_at": string,
"invited_by": string | null,
"joined_at": string | null,
"revoked_at": string | null,
"revoked_by": string | null,
"role": string,
"status": string,
"updated_at": string,
"updated_by": string | null,
"user_id": string,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "workspace_memberships"
        isOneToOne: true
        isSetofReturn: false
      } },
"create_asset":
{ Args: { "p_category": string,"p_condition"?: string,"p_correlation_id"?: string,"p_description"?: string,"p_idempotency_key"?: string,"p_installed_on"?: string,"p_label": string,"p_manufacturer"?: string,"p_model"?: string,"p_property_id": string,"p_space_id"?: string,"p_warranty_expires_on"?: string }; Returns: {
              "category": string,
"condition": string,
"created_at": string,
"created_by": string | null,
"description": string | null,
"id": string,
"installed_on": string | null,
"label": string,
"manufacturer": string | null,
"model": string | null,
"property_id": string,
"space_id": string | null,
"status": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"warranty_expires_on": string | null,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "assets"
        isOneToOne: true
        isSetofReturn: false
      } },
"create_party":
{ Args: { "p_correlation_id"?: string,"p_display_name": string,"p_idempotency_key"?: string,"p_kind": string,"p_workspace_id": string }; Returns: {
              "created_at": string,
"created_by": string | null,
"display_name": string,
"id": string,
"kind": string,
"status": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "parties"
        isOneToOne: true
        isSetofReturn: false
      } },
"create_property":
{ Args: { "p_address_line1"?: string,"p_address_line2"?: string,"p_correlation_id"?: string,"p_country_code"?: string,"p_currency": string,"p_idempotency_key"?: string,"p_jurisdiction_code": string,"p_label": string,"p_locality"?: string,"p_management_mode"?: string,"p_postal_code"?: string,"p_region"?: string,"p_timezone": string,"p_workspace_id": string }; Returns: {
              "address_line1": string | null,
"address_line2": string | null,
"country_code": string | null,
"created_at": string,
"created_by": string | null,
"currency": string,
"external_actions_enabled": boolean,
"id": string,
"jurisdiction_code": string,
"label": string,
"locality": string | null,
"management_mode": string,
"postal_code": string | null,
"region": string | null,
"status": string,
"timezone": string,
"updated_at": string,
"updated_by": string | null,
"usage_mode": string,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "properties"
        isOneToOne: true
        isSetofReturn: false
      } },
"create_space":
{ Args: { "p_access_class"?: string,"p_correlation_id"?: string,"p_description"?: string,"p_idempotency_key"?: string,"p_kind": string,"p_label": string,"p_parent_space_id"?: string,"p_property_id": string,"p_sort_order"?: number }; Returns: {
              "access_class": string,
"created_at": string,
"created_by": string | null,
"description": string | null,
"id": string,
"kind": string,
"label": string,
"parent_space_id": string | null,
"property_id": string,
"sort_order": number,
"status": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "spaces"
        isOneToOne: true
        isSetofReturn: false
      } },
"link_property_party":
{ Args: { "p_correlation_id"?: string,"p_effective_from"?: string,"p_effective_to"?: string,"p_idempotency_key"?: string,"p_party_id": string,"p_property_id": string,"p_role": string }; Returns: {
              "created_at": string,
"created_by": string | null,
"effective_from": string | null,
"effective_to": string | null,
"id": string,
"party_id": string,
"property_id": string,
"role": string,
"status": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "property_parties"
        isOneToOne: true
        isSetofReturn: false
      } },
"platform_readiness":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"record_authority_version":
{ Args: { "p_correlation_id"?: string,"p_effective_from"?: string,"p_expected_current_version_no": number,"p_mode": string,"p_note"?: string,"p_property_id": string }; Returns: {
              "created_at": string,
"created_by": string | null,
"effective_from": string,
"effective_to": string | null,
"evidence_document_id": string | null,
"id": string,
"mode": string,
"note": string | null,
"permitted_actions": (string)[],
"property_id": string,
"supersedes_id": string | null,
"verification_status": string,
"version_no": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "authority_versions"
        isOneToOne: true
        isSetofReturn: false
      } },
"revoke_membership":
{ Args: { "p_correlation_id"?: string,"p_expected_version": number,"p_membership_id": string }; Returns: {
              "created_at": string,
"created_by": string | null,
"display_name": string,
"id": string,
"invited_at": string,
"invited_by": string | null,
"joined_at": string | null,
"revoked_at": string | null,
"revoked_by": string | null,
"role": string,
"status": string,
"updated_at": string,
"updated_by": string | null,
"user_id": string,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "workspace_memberships"
        isOneToOne: true
        isSetofReturn: false
      } },
"update_asset":
{ Args: { "p_asset_id": string,"p_category": string,"p_condition": string,"p_correlation_id"?: string,"p_description": string,"p_expected_version": number,"p_installed_on": string,"p_label": string,"p_manufacturer": string,"p_model": string,"p_space_id": string,"p_status": string,"p_warranty_expires_on": string }; Returns: {
              "category": string,
"condition": string,
"created_at": string,
"created_by": string | null,
"description": string | null,
"id": string,
"installed_on": string | null,
"label": string,
"manufacturer": string | null,
"model": string | null,
"property_id": string,
"space_id": string | null,
"status": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"warranty_expires_on": string | null,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "assets"
        isOneToOne: true
        isSetofReturn: false
      } },
"update_party":
{ Args: { "p_correlation_id"?: string,"p_display_name": string,"p_expected_version": number,"p_party_id": string,"p_status": string }; Returns: {
              "created_at": string,
"created_by": string | null,
"display_name": string,
"id": string,
"kind": string,
"status": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "parties"
        isOneToOne: true
        isSetofReturn: false
      } },
"update_property":
{ Args: { "p_address_line1": string,"p_address_line2": string,"p_correlation_id"?: string,"p_country_code": string,"p_expected_version": number,"p_label": string,"p_locality": string,"p_management_mode": string,"p_postal_code": string,"p_property_id": string,"p_region": string,"p_status": string,"p_timezone": string }; Returns: {
              "address_line1": string | null,
"address_line2": string | null,
"country_code": string | null,
"created_at": string,
"created_by": string | null,
"currency": string,
"external_actions_enabled": boolean,
"id": string,
"jurisdiction_code": string,
"label": string,
"locality": string | null,
"management_mode": string,
"postal_code": string | null,
"region": string | null,
"status": string,
"timezone": string,
"updated_at": string,
"updated_by": string | null,
"usage_mode": string,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "properties"
        isOneToOne: true
        isSetofReturn: false
      } },
"update_property_party":
{ Args: { "p_correlation_id"?: string,"p_effective_from": string,"p_effective_to": string,"p_expected_version": number,"p_property_party_id": string,"p_status": string }; Returns: {
              "created_at": string,
"created_by": string | null,
"effective_from": string | null,
"effective_to": string | null,
"id": string,
"party_id": string,
"property_id": string,
"role": string,
"status": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "property_parties"
        isOneToOne: true
        isSetofReturn: false
      } },
"update_space":
{ Args: { "p_access_class": string,"p_correlation_id"?: string,"p_description": string,"p_expected_version": number,"p_kind": string,"p_label": string,"p_parent_space_id": string,"p_sort_order": number,"p_space_id": string,"p_status": string }; Returns: {
              "access_class": string,
"created_at": string,
"created_by": string | null,
"description": string | null,
"id": string,
"kind": string,
"label": string,
"parent_space_id": string | null,
"property_id": string,
"sort_order": number,
"status": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "spaces"
        isOneToOne: true
        isSetofReturn: false
      } }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            
          }
        }
} as const
