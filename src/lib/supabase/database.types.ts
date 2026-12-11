
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "applicant_notices": {
                  Row: {
                    "application_id": string,"body": string,"created_at": string,"id": string,"kind": string,"language": string,"property_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "application_id": string,"body": string,"created_at"?: string,"id"?: string,"kind": string,"language": string,"property_id": string,"workspace_id": string
                  }
                  Update: {
                    "application_id"?: string,"body"?: string,"created_at"?: string,"id"?: string,"kind"?: string,"language"?: string,"property_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "applicant_notices_application_fkey"
      columns: ["workspace_id","property_id","application_id"]
isOneToOne: false
      referencedRelation: "applications"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"applicants": {
                  Row: {
                    "application_id": string,"created_at": string,"full_name": string,"id": string,"property_id": string,"role": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "application_id": string,"created_at"?: string,"full_name": string,"id"?: string,"property_id": string,"role": string,"workspace_id": string
                  }
                  Update: {
                    "application_id"?: string,"created_at"?: string,"full_name"?: string,"id"?: string,"property_id"?: string,"role"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "applicants_application_fkey"
      columns: ["workspace_id","property_id","application_id"]
isOneToOne: false
      referencedRelation: "applications"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"application_consents": {
                  Row: {
                    "agreed_at": string,"application_id": string,"consent_text_sha256": string,"id": string,"property_id": string,"typed_name": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agreed_at"?: string,"application_id": string,"consent_text_sha256": string,"id"?: string,"property_id": string,"typed_name": string,"workspace_id": string
                  }
                  Update: {
                    "agreed_at"?: string,"application_id"?: string,"consent_text_sha256"?: string,"id"?: string,"property_id"?: string,"typed_name"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "application_consents_application_fkey"
      columns: ["workspace_id","property_id","application_id"]
isOneToOne: false
      referencedRelation: "applications"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"application_documents": {
                  Row: {
                    "application_id": string,"byte_size": number,"created_at": string,"doc_type": string,"file_name": string,"id": string,"media_type": string,"object_key": string,"property_id": string,"sha256": string,"state": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "application_id": string,"byte_size": number,"created_at"?: string,"doc_type": string,"file_name": string,"id"?: string,"media_type": string,"object_key": string,"property_id": string,"sha256": string,"state"?: string,"workspace_id": string
                  }
                  Update: {
                    "application_id"?: string,"byte_size"?: number,"created_at"?: string,"doc_type"?: string,"file_name"?: string,"id"?: string,"media_type"?: string,"object_key"?: string,"property_id"?: string,"sha256"?: string,"state"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "application_documents_application_fkey"
      columns: ["workspace_id","property_id","application_id"]
isOneToOne: false
      referencedRelation: "applications"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"application_events": {
                  Row: {
                    "actor_kind": string,"actor_user_id": string | null,"application_id": string,"at": string,"detail": NonNullable<Json>,"event_type": string,"id": string,"property_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_kind": string,"actor_user_id"?: string | null,"application_id": string,"at"?: string,"detail"?: NonNullable<Json>,"event_type": string,"id"?: string,"property_id": string,"workspace_id": string
                  }
                  Update: {
                    "actor_kind"?: string,"actor_user_id"?: string | null,"application_id"?: string,"at"?: string,"detail"?: NonNullable<Json>,"event_type"?: string,"id"?: string,"property_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "application_events_application_fkey"
      columns: ["workspace_id","property_id","application_id"]
isOneToOne: false
      referencedRelation: "applications"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"application_facts": {
                  Row: {
                    "application_id": string,"confirmed_at": string | null,"confirmed_by": string | null,"created_at": string,"document_id": string | null,"id": string,"name": string,"note": string | null,"property_id": string,"source": string,"status": string,"updated_at": string,"updated_by": string | null,"value": NonNullable<Json>,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "application_id": string,"confirmed_at"?: string | null,"confirmed_by"?: string | null,"created_at"?: string,"document_id"?: string | null,"id"?: string,"name": string,"note"?: string | null,"property_id": string,"source": string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"value": NonNullable<Json>,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "application_id"?: string,"confirmed_at"?: string | null,"confirmed_by"?: string | null,"created_at"?: string,"document_id"?: string | null,"id"?: string,"name"?: string,"note"?: string | null,"property_id"?: string,"source"?: string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"value"?: NonNullable<Json>,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "application_facts_application_fkey"
      columns: ["workspace_id","property_id","application_id"]
isOneToOne: false
      referencedRelation: "applications"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"applications": {
                  Row: {
                    "accommodation_note": string | null,"accommodation_requested_at": string | null,"accommodation_resolved_at": string | null,"closed_at": string | null,"contact_email": string | null,"contact_phone": string | null,"created_at": string,"id": string,"language": string,"property_id": string,"started_at": string,"status": string,"submitted_at": string | null,"token_hash": string,"updated_at": string,"updated_by": string | null,"vacancy_id": string,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accommodation_note"?: string | null,"accommodation_requested_at"?: string | null,"accommodation_resolved_at"?: string | null,"closed_at"?: string | null,"contact_email"?: string | null,"contact_phone"?: string | null,"created_at"?: string,"id"?: string,"language"?: string,"property_id": string,"started_at"?: string,"status"?: string,"submitted_at"?: string | null,"token_hash": string,"updated_at"?: string,"updated_by"?: string | null,"vacancy_id": string,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "accommodation_note"?: string | null,"accommodation_requested_at"?: string | null,"accommodation_resolved_at"?: string | null,"closed_at"?: string | null,"contact_email"?: string | null,"contact_phone"?: string | null,"created_at"?: string,"id"?: string,"language"?: string,"property_id"?: string,"started_at"?: string,"status"?: string,"submitted_at"?: string | null,"token_hash"?: string,"updated_at"?: string,"updated_by"?: string | null,"vacancy_id"?: string,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "applications_vacancy_fkey"
      columns: ["workspace_id","property_id","vacancy_id"]
isOneToOne: false
      referencedRelation: "vacancies"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"assets": {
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
                },"case_quotes": {
                  Row: {
                    "amount_minor": number,"case_id": string,"contractor_party_id": string,"created_at": string,"created_by": string | null,"currency": string,"decided_at": string | null,"decided_by": string | null,"decision_note": string | null,"document_id": string | null,"expense_id": string | null,"id": string,"property_id": string,"received_on": string,"scope": string,"status": string,"updated_at": string,"updated_by": string | null,"valid_until": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_minor": number,"case_id": string,"contractor_party_id": string,"created_at"?: string,"created_by"?: string | null,"currency": string,"decided_at"?: string | null,"decided_by"?: string | null,"decision_note"?: string | null,"document_id"?: string | null,"expense_id"?: string | null,"id"?: string,"property_id": string,"received_on": string,"scope": string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"valid_until"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "amount_minor"?: number,"case_id"?: string,"contractor_party_id"?: string,"created_at"?: string,"created_by"?: string | null,"currency"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"decision_note"?: string | null,"document_id"?: string | null,"expense_id"?: string | null,"id"?: string,"property_id"?: string,"received_on"?: string,"scope"?: string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"valid_until"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "case_quotes_case_fkey"
      columns: ["workspace_id","property_id","case_id"]
isOneToOne: false
      referencedRelation: "maintenance_cases"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "case_quotes_document_fkey"
      columns: ["workspace_id","property_id","document_id"]
isOneToOne: false
      referencedRelation: "documents"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "case_quotes_expense_fkey"
      columns: ["workspace_id","property_id","expense_id"]
isOneToOne: false
      referencedRelation: "expenses"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "case_quotes_party_fkey"
      columns: ["workspace_id","contractor_party_id"]
isOneToOne: false
      referencedRelation: "parties"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"case_reports": {
                  Row: {
                    "case_id": string,"created_at": string,"created_by": string | null,"id": string,"maintenance_request_id": string | null,"property_id": string,"received_at": string,"summary": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "case_id": string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"maintenance_request_id"?: string | null,"property_id": string,"received_at": string,"summary": string,"workspace_id": string
                  }
                  Update: {
                    "case_id"?: string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"maintenance_request_id"?: string | null,"property_id"?: string,"received_at"?: string,"summary"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "case_reports_case_fkey"
      columns: ["workspace_id","property_id","case_id"]
isOneToOne: false
      referencedRelation: "maintenance_cases"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "case_reports_request_fkey"
      columns: ["workspace_id","property_id","maintenance_request_id"]
isOneToOne: false
      referencedRelation: "maintenance_requests"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"channel_contacts": {
                  Row: {
                    "address": string,"channel": string,"created_at": string,"created_by": string | null,"id": string,"label": string | null,"language": string | null,"party_id": string | null,"property_id": string,"role": string,"status": string,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address": string,"channel": string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"label"?: string | null,"language"?: string | null,"party_id"?: string | null,"property_id": string,"role"?: string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "address"?: string,"channel"?: string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"label"?: string | null,"language"?: string | null,"party_id"?: string | null,"property_id"?: string,"role"?: string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "channel_contacts_party_fkey"
      columns: ["workspace_id","party_id"]
isOneToOne: false
      referencedRelation: "parties"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "channel_contacts_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"channel_endpoints": {
                  Row: {
                    "address": string,"channel": string,"created_at": string,"created_by": string | null,"id": string,"label": string | null,"property_id": string,"provider": string,"status": string,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address": string,"channel": string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"label"?: string | null,"property_id": string,"provider": string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "address"?: string,"channel"?: string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"label"?: string | null,"property_id"?: string,"provider"?: string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "channel_endpoints_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"consent_form_templates": {
                  Row: {
                    "agreement": string,"agreement_sha256": string,"created_at": string,"id": string,"language": string,"property_id": string,"published_at": string,"published_by": string,"questions": NonNullable<Json>,"request_type": string,"retired_at": string | null,"retired_by": string | null,"status": string,"template_version": number,"title": string,"updated_at": string,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agreement": string,"agreement_sha256": string,"created_at"?: string,"id"?: string,"language": string,"property_id": string,"published_at"?: string,"published_by": string,"questions": NonNullable<Json>,"request_type": string,"retired_at"?: string | null,"retired_by"?: string | null,"status"?: string,"template_version": number,"title": string,"updated_at"?: string,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "agreement"?: string,"agreement_sha256"?: string,"created_at"?: string,"id"?: string,"language"?: string,"property_id"?: string,"published_at"?: string,"published_by"?: string,"questions"?: NonNullable<Json>,"request_type"?: string,"retired_at"?: string | null,"retired_by"?: string | null,"status"?: string,"template_version"?: number,"title"?: string,"updated_at"?: string,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "consent_form_templates_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"consent_requests": {
                  Row: {
                    "conversation_id": string | null,"created_at": string,"decided_at": string | null,"decided_by": string | null,"decision_note": string | null,"form_sent_at": string | null,"id": string,"language": string,"property_id": string,"request_type": string,"signed_at": string | null,"status": string,"summary": string,"template_id": string | null,"tenant_contact": string,"token_expires_at": string | null,"token_hash": string | null,"updated_at": string,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "conversation_id"?: string | null,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"decision_note"?: string | null,"form_sent_at"?: string | null,"id"?: string,"language"?: string,"property_id": string,"request_type": string,"signed_at"?: string | null,"status"?: string,"summary": string,"template_id"?: string | null,"tenant_contact": string,"token_expires_at"?: string | null,"token_hash"?: string | null,"updated_at"?: string,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "conversation_id"?: string | null,"created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"decision_note"?: string | null,"form_sent_at"?: string | null,"id"?: string,"language"?: string,"property_id"?: string,"request_type"?: string,"signed_at"?: string | null,"status"?: string,"summary"?: string,"template_id"?: string | null,"tenant_contact"?: string,"token_expires_at"?: string | null,"token_hash"?: string | null,"updated_at"?: string,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "consent_requests_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "consent_requests_template_fkey"
      columns: ["workspace_id","template_id"]
isOneToOne: false
      referencedRelation: "consent_form_templates"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"consent_signatures": {
                  Row: {
                    "agreement_sha256": string,"answers": NonNullable<Json>,"id": string,"ip": string | null,"property_id": string,"request_id": string,"signed_at": string,"signer_kind": string,"signer_name": string,"signer_user_id": string | null,"user_agent": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agreement_sha256": string,"answers"?: NonNullable<Json>,"id"?: string,"ip"?: string | null,"property_id": string,"request_id": string,"signed_at"?: string,"signer_kind": string,"signer_name": string,"signer_user_id"?: string | null,"user_agent"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "agreement_sha256"?: string,"answers"?: NonNullable<Json>,"id"?: string,"ip"?: string | null,"property_id"?: string,"request_id"?: string,"signed_at"?: string,"signer_kind"?: string,"signer_name"?: string,"signer_user_id"?: string | null,"user_agent"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "consent_signatures_request_fkey"
      columns: ["workspace_id","request_id"]
isOneToOne: false
      referencedRelation: "consent_requests"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"conversations": {
                  Row: {
                    "agent_state": NonNullable<Json>,"channel": string,"closed_at": string | null,"contact_address": string,"created_at": string,"created_by": string | null,"endpoint_id": string,"id": string,"last_responder": string | null,"opened_at": string,"property_id": string,"status": string,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "agent_state"?: NonNullable<Json>,"channel": string,"closed_at"?: string | null,"contact_address": string,"created_at"?: string,"created_by"?: string | null,"endpoint_id": string,"id"?: string,"last_responder"?: string | null,"opened_at"?: string,"property_id": string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "agent_state"?: NonNullable<Json>,"channel"?: string,"closed_at"?: string | null,"contact_address"?: string,"created_at"?: string,"created_by"?: string | null,"endpoint_id"?: string,"id"?: string,"last_responder"?: string | null,"opened_at"?: string,"property_id"?: string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "conversations_endpoint_fkey"
      columns: ["workspace_id","property_id","endpoint_id"]
isOneToOne: false
      referencedRelation: "channel_endpoints"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "conversations_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"dispatch_mandates": {
                  Row: {
                    "created_at": string,"granted_at": string,"granted_by": string,"id": string,"property_id": string,"revoked_at": string | null,"revoked_by": string | null,"updated_at": string,"urgencies": (string)[],"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"granted_at"?: string,"granted_by": string,"id"?: string,"property_id": string,"revoked_at"?: string | null,"revoked_by"?: string | null,"updated_at"?: string,"urgencies": (string)[],"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"granted_at"?: string,"granted_by"?: string,"id"?: string,"property_id"?: string,"revoked_at"?: string | null,"revoked_by"?: string | null,"updated_at"?: string,"urgencies"?: (string)[],"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "dispatch_mandates_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"document_links": {
                  Row: {
                    "created_at": string,"created_by": string | null,"document_id": string,"id": string,"lease_version_id": string | null,"link_kind": string,"property_id": string,"tenancy_id": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"document_id": string,"id"?: string,"lease_version_id"?: string | null,"link_kind": string,"property_id": string,"tenancy_id"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"document_id"?: string,"id"?: string,"lease_version_id"?: string | null,"link_kind"?: string,"property_id"?: string,"tenancy_id"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "document_links_document_fkey"
      columns: ["workspace_id","property_id","document_id"]
isOneToOne: false
      referencedRelation: "documents"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "document_links_lease_fkey"
      columns: ["workspace_id","property_id","lease_version_id"]
isOneToOne: false
      referencedRelation: "lease_versions"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "document_links_tenancy_fkey"
      columns: ["workspace_id","property_id","tenancy_id"]
isOneToOne: false
      referencedRelation: "tenancies"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"documents": {
                  Row: {
                    "byte_size": number,"created_at": string,"created_by": string | null,"document_kind": string,"finalized_at": string | null,"id": string,"ingestion_state": string,"media_type": string,"object_key": string,"original_name": string,"property_id": string,"rejection_code": string | null,"scan_status": string,"sha256": string,"source_kind": string,"updated_at": string,"updated_by": string | null,"verified_at": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "byte_size": number,"created_at"?: string,"created_by"?: string | null,"document_kind"?: string,"finalized_at"?: string | null,"id"?: string,"ingestion_state"?: string,"media_type": string,"object_key": string,"original_name": string,"property_id": string,"rejection_code"?: string | null,"scan_status"?: string,"sha256": string,"source_kind"?: string,"updated_at"?: string,"updated_by"?: string | null,"verified_at"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "byte_size"?: number,"created_at"?: string,"created_by"?: string | null,"document_kind"?: string,"finalized_at"?: string | null,"id"?: string,"ingestion_state"?: string,"media_type"?: string,"object_key"?: string,"original_name"?: string,"property_id"?: string,"rejection_code"?: string | null,"scan_status"?: string,"sha256"?: string,"source_kind"?: string,"updated_at"?: string,"updated_by"?: string | null,"verified_at"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "documents_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"evidence": {
                  Row: {
                    "created_at": string,"document_id": string,"excerpt": string,"extraction_run_id": string | null,"extraction_version": string,"id": string,"locator_kind": string,"page_end": number | null,"page_number": number | null,"property_id": string,"source_hash": string,"text_end": number | null,"text_start": number | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"document_id": string,"excerpt": string,"extraction_run_id"?: string | null,"extraction_version": string,"id"?: string,"locator_kind": string,"page_end"?: number | null,"page_number"?: number | null,"property_id": string,"source_hash": string,"text_end"?: number | null,"text_start"?: number | null,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"document_id"?: string,"excerpt"?: string,"extraction_run_id"?: string | null,"extraction_version"?: string,"id"?: string,"locator_kind"?: string,"page_end"?: number | null,"page_number"?: number | null,"property_id"?: string,"source_hash"?: string,"text_end"?: number | null,"text_start"?: number | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "evidence_document_fkey"
      columns: ["workspace_id","property_id","document_id"]
isOneToOne: false
      referencedRelation: "documents"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "evidence_run_fkey"
      columns: ["workspace_id","property_id","extraction_run_id"]
isOneToOne: false
      referencedRelation: "extraction_runs"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"expenses": {
                  Row: {
                    "amount_minor": number,"category": string,"created_at": string,"created_by": string | null,"currency": string,"description": string,"id": string,"incurred_on": string,"invoice_document_id": string | null,"paid_on": string | null,"payee": string,"property_id": string,"source_id": string | null,"source_kind": string,"status": string,"tenancy_id": string | null,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_minor": number,"category": string,"created_at"?: string,"created_by"?: string | null,"currency": string,"description": string,"id"?: string,"incurred_on": string,"invoice_document_id"?: string | null,"paid_on"?: string | null,"payee": string,"property_id": string,"source_id"?: string | null,"source_kind"?: string,"status": string,"tenancy_id"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "amount_minor"?: number,"category"?: string,"created_at"?: string,"created_by"?: string | null,"currency"?: string,"description"?: string,"id"?: string,"incurred_on"?: string,"invoice_document_id"?: string | null,"paid_on"?: string | null,"payee"?: string,"property_id"?: string,"source_id"?: string | null,"source_kind"?: string,"status"?: string,"tenancy_id"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "expenses_invoice_fkey"
      columns: ["workspace_id","property_id","invoice_document_id"]
isOneToOne: false
      referencedRelation: "documents"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "expenses_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "expenses_tenancy_fkey"
      columns: ["workspace_id","property_id","tenancy_id"]
isOneToOne: false
      referencedRelation: "tenancies"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"extraction_runs": {
                  Row: {
                    "attempts": number,"created_at": string,"document_id": string,"error_code": string | null,"extraction_kind": string,"extractor_id": string | null,"extractor_version": string | null,"finished_at": string | null,"id": string,"lease_version_id": string | null,"model": string | null,"property_id": string,"requested_at": string,"requested_by": string | null,"rule_set_id": string | null,"started_at": string | null,"status": string,"updated_at": string,"updated_by": string | null,"version": number,"warnings": NonNullable<Json>,"worker": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"created_at"?: string,"document_id": string,"error_code"?: string | null,"extraction_kind": string,"extractor_id"?: string | null,"extractor_version"?: string | null,"finished_at"?: string | null,"id"?: string,"lease_version_id"?: string | null,"model"?: string | null,"property_id": string,"requested_at"?: string,"requested_by"?: string | null,"rule_set_id"?: string | null,"started_at"?: string | null,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"warnings"?: NonNullable<Json>,"worker"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "attempts"?: number,"created_at"?: string,"document_id"?: string,"error_code"?: string | null,"extraction_kind"?: string,"extractor_id"?: string | null,"extractor_version"?: string | null,"finished_at"?: string | null,"id"?: string,"lease_version_id"?: string | null,"model"?: string | null,"property_id"?: string,"requested_at"?: string,"requested_by"?: string | null,"rule_set_id"?: string | null,"started_at"?: string | null,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"warnings"?: NonNullable<Json>,"worker"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "extraction_runs_document_fkey"
      columns: ["workspace_id","property_id","document_id"]
isOneToOne: false
      referencedRelation: "documents"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "extraction_runs_lease_fkey"
      columns: ["workspace_id","property_id","lease_version_id"]
isOneToOne: false
      referencedRelation: "lease_versions"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "extraction_runs_rule_set_fkey"
      columns: ["workspace_id","property_id","rule_set_id"]
isOneToOne: false
      referencedRelation: "lease_rule_sets"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"fact_proposal_evidence": {
                  Row: {
                    "created_at": string,"evidence_id": string,"property_id": string,"proposal_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"evidence_id": string,"property_id": string,"proposal_id": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"evidence_id"?: string,"property_id"?: string,"proposal_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "fact_proposal_evidence_evidence_fkey"
      columns: ["workspace_id","property_id","evidence_id"]
isOneToOne: false
      referencedRelation: "evidence"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "fact_proposal_evidence_proposal_fkey"
      columns: ["workspace_id","property_id","proposal_id"]
isOneToOne: false
      referencedRelation: "fact_proposals"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"fact_proposals": {
                  Row: {
                    "actor_kind": string,"corrects_proposal_id": string | null,"created_at": string,"effective_from": string | null,"effective_to": string | null,"expected_current_fact_id": string | null,"extraction_run_id": string | null,"extraction_status": string,"field_key": string,"id": string,"lease_version_id": string | null,"note": string | null,"property_id": string,"proposed_by": string | null,"status": string,"subject_kind": string,"updated_at": string,"updated_by": string | null,"value_json": Json | null,"value_type": string,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_kind": string,"corrects_proposal_id"?: string | null,"created_at"?: string,"effective_from"?: string | null,"effective_to"?: string | null,"expected_current_fact_id"?: string | null,"extraction_run_id"?: string | null,"extraction_status": string,"field_key": string,"id"?: string,"lease_version_id"?: string | null,"note"?: string | null,"property_id": string,"proposed_by"?: string | null,"status"?: string,"subject_kind": string,"updated_at"?: string,"updated_by"?: string | null,"value_json"?: Json | null,"value_type": string,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "actor_kind"?: string,"corrects_proposal_id"?: string | null,"created_at"?: string,"effective_from"?: string | null,"effective_to"?: string | null,"expected_current_fact_id"?: string | null,"extraction_run_id"?: string | null,"extraction_status"?: string,"field_key"?: string,"id"?: string,"lease_version_id"?: string | null,"note"?: string | null,"property_id"?: string,"proposed_by"?: string | null,"status"?: string,"subject_kind"?: string,"updated_at"?: string,"updated_by"?: string | null,"value_json"?: Json | null,"value_type"?: string,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "fact_proposals_corrects_fkey"
      columns: ["workspace_id","property_id","corrects_proposal_id"]
isOneToOne: false
      referencedRelation: "fact_proposals"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "fact_proposals_lease_fkey"
      columns: ["workspace_id","property_id","lease_version_id"]
isOneToOne: false
      referencedRelation: "lease_versions"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "fact_proposals_run_fkey"
      columns: ["workspace_id","property_id","extraction_run_id"]
isOneToOne: false
      referencedRelation: "extraction_runs"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"fact_review_events": {
                  Row: {
                    "actor_user_id": string,"decision": string,"id": string,"occurred_at": string,"prior_fact_id": string | null,"property_id": string,"proposal_id": string,"reason": string | null,"verified_fact_id": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_user_id": string,"decision": string,"id"?: string,"occurred_at"?: string,"prior_fact_id"?: string | null,"property_id": string,"proposal_id": string,"reason"?: string | null,"verified_fact_id"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "actor_user_id"?: string,"decision"?: string,"id"?: string,"occurred_at"?: string,"prior_fact_id"?: string | null,"property_id"?: string,"proposal_id"?: string,"reason"?: string | null,"verified_fact_id"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "fact_review_events_fact_fkey"
      columns: ["workspace_id","property_id","verified_fact_id"]
isOneToOne: false
      referencedRelation: "verified_facts"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "fact_review_events_prior_fkey"
      columns: ["workspace_id","property_id","prior_fact_id"]
isOneToOne: false
      referencedRelation: "verified_facts"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "fact_review_events_proposal_fkey"
      columns: ["workspace_id","property_id","proposal_id"]
isOneToOne: false
      referencedRelation: "fact_proposals"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"lease_intakes": {
                  Row: {
                    "amends_tenancy_id": string | null,"created_at": string,"created_by": string | null,"creates_property": boolean,"document_id": string | null,"id": string,"lease_version_id": string | null,"property_id": string,"status": string,"tenancy_id": string | null,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amends_tenancy_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"creates_property"?: boolean,"document_id"?: string | null,"id"?: string,"lease_version_id"?: string | null,"property_id": string,"status"?: string,"tenancy_id"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "amends_tenancy_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"creates_property"?: boolean,"document_id"?: string | null,"id"?: string,"lease_version_id"?: string | null,"property_id"?: string,"status"?: string,"tenancy_id"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lease_intakes_amends_fkey"
      columns: ["workspace_id","property_id","amends_tenancy_id"]
isOneToOne: false
      referencedRelation: "tenancies"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "lease_intakes_document_fkey"
      columns: ["workspace_id","property_id","document_id"]
isOneToOne: false
      referencedRelation: "documents"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "lease_intakes_lease_fkey"
      columns: ["workspace_id","property_id","lease_version_id"]
isOneToOne: false
      referencedRelation: "lease_versions"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "lease_intakes_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "lease_intakes_tenancy_fkey"
      columns: ["workspace_id","property_id","tenancy_id"]
isOneToOne: false
      referencedRelation: "tenancies"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"lease_rule_sets": {
                  Row: {
                    "created_at": string,"extracted_at": string,"extractor_id": string,"extractor_version": string,"id": string,"lease_version_id": string,"model": string,"property_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"extracted_at": string,"extractor_id": string,"extractor_version": string,"id"?: string,"lease_version_id": string,"model": string,"property_id": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"extracted_at"?: string,"extractor_id"?: string,"extractor_version"?: string,"id"?: string,"lease_version_id"?: string,"model"?: string,"property_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lease_rule_sets_lease_fkey"
      columns: ["workspace_id","property_id","lease_version_id"]
isOneToOne: false
      referencedRelation: "lease_versions"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"lease_rules": {
                  Row: {
                    "clause": string | null,"created_at": string,"created_by": string | null,"effect": string,"evidence": NonNullable<Json>,"id": string,"property_id": string,"reviewed_at": string | null,"reviewed_by_label": string | null,"rule_key": string,"rule_set_id": string,"statement": string,"topic": string,"updated_at": string,"updated_by": string | null,"verification_status": string,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "clause"?: string | null,"created_at"?: string,"created_by"?: string | null,"effect": string,"evidence": NonNullable<Json>,"id"?: string,"property_id": string,"reviewed_at"?: string | null,"reviewed_by_label"?: string | null,"rule_key": string,"rule_set_id": string,"statement": string,"topic": string,"updated_at"?: string,"updated_by"?: string | null,"verification_status"?: string,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "clause"?: string | null,"created_at"?: string,"created_by"?: string | null,"effect"?: string,"evidence"?: NonNullable<Json>,"id"?: string,"property_id"?: string,"reviewed_at"?: string | null,"reviewed_by_label"?: string | null,"rule_key"?: string,"rule_set_id"?: string,"statement"?: string,"topic"?: string,"updated_at"?: string,"updated_by"?: string | null,"verification_status"?: string,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lease_rules_set_fkey"
      columns: ["workspace_id","property_id","rule_set_id"]
isOneToOne: false
      referencedRelation: "lease_rule_sets"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"lease_sections": {
                  Row: {
                    "body": string,"clause": string | null,"created_at": string,"document_id": string,"extraction_run_id": string,"heading": string,"id": string,"lease_version_id": string,"locators": (string)[],"property_id": string,"section_key": string,"source_hash": string,"topics": (string)[],"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"clause"?: string | null,"created_at"?: string,"document_id": string,"extraction_run_id": string,"heading": string,"id"?: string,"lease_version_id": string,"locators": (string)[],"property_id": string,"section_key": string,"source_hash": string,"topics": (string)[],"workspace_id": string
                  }
                  Update: {
                    "body"?: string,"clause"?: string | null,"created_at"?: string,"document_id"?: string,"extraction_run_id"?: string,"heading"?: string,"id"?: string,"lease_version_id"?: string,"locators"?: (string)[],"property_id"?: string,"section_key"?: string,"source_hash"?: string,"topics"?: (string)[],"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lease_sections_document_fkey"
      columns: ["workspace_id","property_id","document_id"]
isOneToOne: false
      referencedRelation: "documents"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "lease_sections_lease_fkey"
      columns: ["workspace_id","property_id","lease_version_id"]
isOneToOne: false
      referencedRelation: "lease_versions"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "lease_sections_run_fkey"
      columns: ["workspace_id","property_id","extraction_run_id"]
isOneToOne: false
      referencedRelation: "extraction_runs"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"lease_versions": {
                  Row: {
                    "activated_at": string | null,"activated_by": string | null,"confirmed_terms": Json | null,"created_at": string,"created_by": string | null,"effective_from": string | null,"effective_to": string | null,"id": string,"property_id": string,"source_byte_size": number | null,"source_document_id": string | null,"source_media_type": string | null,"source_sha256": string,"status": string,"tenancy_id": string,"title": string,"updated_at": string,"updated_by": string | null,"version": number,"version_no": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "activated_at"?: string | null,"activated_by"?: string | null,"confirmed_terms"?: Json | null,"created_at"?: string,"created_by"?: string | null,"effective_from"?: string | null,"effective_to"?: string | null,"id"?: string,"property_id": string,"source_byte_size"?: number | null,"source_document_id"?: string | null,"source_media_type"?: string | null,"source_sha256": string,"status"?: string,"tenancy_id": string,"title": string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"version_no": number,"workspace_id": string
                  }
                  Update: {
                    "activated_at"?: string | null,"activated_by"?: string | null,"confirmed_terms"?: Json | null,"created_at"?: string,"created_by"?: string | null,"effective_from"?: string | null,"effective_to"?: string | null,"id"?: string,"property_id"?: string,"source_byte_size"?: number | null,"source_document_id"?: string | null,"source_media_type"?: string | null,"source_sha256"?: string,"status"?: string,"tenancy_id"?: string,"title"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"version_no"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "lease_versions_source_document_fkey"
      columns: ["workspace_id","property_id","source_document_id"]
isOneToOne: false
      referencedRelation: "documents"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "lease_versions_tenancy_fkey"
      columns: ["workspace_id","property_id","tenancy_id"]
isOneToOne: false
      referencedRelation: "tenancies"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"legal_case_events": {
                  Row: {
                    "case_id": string,"created_at": string,"event_type": string,"id": string,"occurred_at": string,"payload": NonNullable<Json>,"property_id": string,"seq": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "case_id": string,"created_at"?: string,"event_type": string,"id"?: string,"occurred_at": string,"payload": NonNullable<Json>,"property_id": string,"seq"?: never,"workspace_id": string
                  }
                  Update: {
                    "case_id"?: string,"created_at"?: string,"event_type"?: string,"id"?: string,"occurred_at"?: string,"payload"?: NonNullable<Json>,"property_id"?: string,"seq"?: never,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "legal_case_events_case_fkey"
      columns: ["workspace_id","property_id","case_id"]
isOneToOne: false
      referencedRelation: "legal_cases"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"legal_cases": {
                  Row: {
                    "categories": (string)[],"closed_at": string | null,"contact_address": string,"conversation_id": string | null,"created_at": string,"created_by": string | null,"id": string,"opened_at": string,"owner_acknowledged_at": string | null,"owner_alerted_at": string | null,"property_id": string,"protected_activity": boolean,"sensitive": boolean,"status": string,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "categories"?: (string)[],"closed_at"?: string | null,"contact_address": string,"conversation_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"id"?: string,"opened_at": string,"owner_acknowledged_at"?: string | null,"owner_alerted_at"?: string | null,"property_id": string,"protected_activity"?: boolean,"sensitive"?: boolean,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "categories"?: (string)[],"closed_at"?: string | null,"contact_address"?: string,"conversation_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"id"?: string,"opened_at"?: string,"owner_acknowledged_at"?: string | null,"owner_alerted_at"?: string | null,"property_id"?: string,"protected_activity"?: boolean,"sensitive"?: boolean,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "legal_cases_conversation_fkey"
      columns: ["workspace_id","property_id","conversation_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "legal_cases_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"maintenance_cases": {
                  Row: {
                    "category": string,"completed_on": string | null,"created_at": string,"created_by": string | null,"id": string,"location_certainty": string,"property_id": string,"repair_status": string,"responsibility_note": string | null,"responsibility_party": string | null,"responsibility_status": string,"space_ids": (string)[],"title": string,"updated_at": string,"updated_by": string | null,"urgency": string,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "category": string,"completed_on"?: string | null,"created_at"?: string,"created_by"?: string | null,"id"?: string,"location_certainty": string,"property_id": string,"repair_status"?: string,"responsibility_note"?: string | null,"responsibility_party"?: string | null,"responsibility_status"?: string,"space_ids"?: (string)[],"title": string,"updated_at"?: string,"updated_by"?: string | null,"urgency": string,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "category"?: string,"completed_on"?: string | null,"created_at"?: string,"created_by"?: string | null,"id"?: string,"location_certainty"?: string,"property_id"?: string,"repair_status"?: string,"responsibility_note"?: string | null,"responsibility_party"?: string | null,"responsibility_status"?: string,"space_ids"?: (string)[],"title"?: string,"updated_at"?: string,"updated_by"?: string | null,"urgency"?: string,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "maintenance_cases_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"maintenance_contact_methods": {
                  Row: {
                    "address": string,"availability": string,"contact_id": string,"created_at": string,"created_by": string | null,"id": string,"label": string | null,"method": string,"rank": number,"status": string,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address": string,"availability"?: string,"contact_id": string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"label"?: string | null,"method": string,"rank": number,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "address"?: string,"availability"?: string,"contact_id"?: string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"label"?: string | null,"method"?: string,"rank"?: number,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "maintenance_contact_methods_contact_fkey"
      columns: ["workspace_id","contact_id"]
isOneToOne: false
      referencedRelation: "maintenance_contacts"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"maintenance_contact_services": {
                  Row: {
                    "category": string,"contact_id": string,"created_at": string,"created_by": string | null,"id": string,"notes": string | null,"priority": number,"status": string,"updated_at": string,"updated_by": string | null,"urgencies": (string)[],"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "category": string,"contact_id": string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"notes"?: string | null,"priority"?: number,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"urgencies"?: (string)[],"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "category"?: string,"contact_id"?: string,"created_at"?: string,"created_by"?: string | null,"id"?: string,"notes"?: string | null,"priority"?: number,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"urgencies"?: (string)[],"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "maintenance_contact_services_contact_fkey"
      columns: ["workspace_id","contact_id"]
isOneToOne: false
      referencedRelation: "maintenance_contacts"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"maintenance_contacts": {
                  Row: {
                    "all_properties": boolean,"created_at": string,"created_by": string | null,"id": string,"notes": string | null,"party_id": string,"status": string,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "all_properties"?: boolean,"created_at"?: string,"created_by"?: string | null,"id"?: string,"notes"?: string | null,"party_id": string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "all_properties"?: boolean,"created_at"?: string,"created_by"?: string | null,"id"?: string,"notes"?: string | null,"party_id"?: string,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "maintenance_contacts_party_fkey"
      columns: ["workspace_id","party_id"]
isOneToOne: false
      referencedRelation: "parties"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"maintenance_dispatch_events": {
                  Row: {
                    "created_at": string,"detail": NonNullable<Json>,"dispatch_id": string,"id": number,"kind": string,"property_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"detail"?: NonNullable<Json>,"dispatch_id": string,"id"?: never,"kind": string,"property_id": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"detail"?: NonNullable<Json>,"dispatch_id"?: string,"id"?: never,"kind"?: string,"property_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "maintenance_dispatch_events_dispatch_fkey"
      columns: ["workspace_id","dispatch_id"]
isOneToOne: false
      referencedRelation: "maintenance_dispatches"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"maintenance_dispatches": {
                  Row: {
                    "address": string,"attempt_no": number,"contact_id": string | null,"contact_name": string,"created_at": string,"deadline_at": string | null,"id": string,"method": string,"notice_hours": number | null,"property_id": string,"reply_code": string,"request_id": string,"responded_at": string | null,"sent_at": string | null,"status": string,"token_hash": string | null,"updated_at": string,"version": number,"visit_end": string | null,"visit_start": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address": string,"attempt_no": number,"contact_id"?: string | null,"contact_name": string,"created_at"?: string,"deadline_at"?: string | null,"id"?: string,"method": string,"notice_hours"?: number | null,"property_id": string,"reply_code": string,"request_id": string,"responded_at"?: string | null,"sent_at"?: string | null,"status": string,"token_hash"?: string | null,"updated_at"?: string,"version"?: number,"visit_end"?: string | null,"visit_start"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "address"?: string,"attempt_no"?: number,"contact_id"?: string | null,"contact_name"?: string,"created_at"?: string,"deadline_at"?: string | null,"id"?: string,"method"?: string,"notice_hours"?: number | null,"property_id"?: string,"reply_code"?: string,"request_id"?: string,"responded_at"?: string | null,"sent_at"?: string | null,"status"?: string,"token_hash"?: string | null,"updated_at"?: string,"version"?: number,"visit_end"?: string | null,"visit_start"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "maintenance_dispatches_contact_fkey"
      columns: ["workspace_id","contact_id"]
isOneToOne: false
      referencedRelation: "maintenance_contacts"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "maintenance_dispatches_request_fkey"
      columns: ["workspace_id","property_id","request_id"]
isOneToOne: false
      referencedRelation: "maintenance_requests"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"maintenance_photos": {
                  Row: {
                    "byte_size": number,"created_at": string,"evidence_ref": string,"id": string,"media_type": string,"object_key": string,"property_id": string,"request_id": string,"sha256": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "byte_size": number,"created_at"?: string,"evidence_ref": string,"id": string,"media_type": string,"object_key": string,"property_id": string,"request_id": string,"sha256": string,"workspace_id": string
                  }
                  Update: {
                    "byte_size"?: number,"created_at"?: string,"evidence_ref"?: string,"id"?: string,"media_type"?: string,"object_key"?: string,"property_id"?: string,"request_id"?: string,"sha256"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "maintenance_photos_request_fkey"
      columns: ["workspace_id","property_id","request_id"]
isOneToOne: false
      referencedRelation: "maintenance_requests"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"maintenance_proposals": {
                  Row: {
                    "created_at": string,"id": string,"property_id": string,"proposal": NonNullable<Json>,"proposal_version": number,"request_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"property_id": string,"proposal": NonNullable<Json>,"proposal_version": number,"request_id": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"property_id"?: string,"proposal"?: NonNullable<Json>,"proposal_version"?: number,"request_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "maintenance_proposals_request_fkey"
      columns: ["workspace_id","property_id","request_id"]
isOneToOne: false
      referencedRelation: "maintenance_requests"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"maintenance_requests": {
                  Row: {
                    "asset_ids": (string)[],"category": string,"contact_address": string,"conversation_id": string | null,"created_at": string,"created_by": string | null,"details": NonNullable<Json>,"id": string,"language": string,"logged_at": string | null,"opened_at": string,"property_id": string,"proposal_version": number,"space_ids": (string)[],"status": string,"summary": string,"updated_at": string,"updated_by": string | null,"urgency": string,"urgency_source": string,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "asset_ids"?: (string)[],"category"?: string,"contact_address": string,"conversation_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"details"?: NonNullable<Json>,"id": string,"language"?: string,"logged_at"?: string | null,"opened_at": string,"property_id": string,"proposal_version"?: number,"space_ids"?: (string)[],"status"?: string,"summary"?: string,"updated_at"?: string,"updated_by"?: string | null,"urgency"?: string,"urgency_source"?: string,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "asset_ids"?: (string)[],"category"?: string,"contact_address"?: string,"conversation_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"details"?: NonNullable<Json>,"id"?: string,"language"?: string,"logged_at"?: string | null,"opened_at"?: string,"property_id"?: string,"proposal_version"?: number,"space_ids"?: (string)[],"status"?: string,"summary"?: string,"updated_at"?: string,"updated_by"?: string | null,"urgency"?: string,"urgency_source"?: string,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "maintenance_requests_conversation_fkey"
      columns: ["workspace_id","property_id","conversation_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "maintenance_requests_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"message_parts": {
                  Row: {
                    "body": string,"created_at": string,"created_by": string | null,"delivery_error_code": string | null,"delivery_status": string,"delivery_updated_at": string | null,"id": string,"message_id": string,"part_no": number,"property_id": string,"provider_message_id": string | null,"send_error": string | null,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"created_at"?: string,"created_by"?: string | null,"delivery_error_code"?: string | null,"delivery_status"?: string,"delivery_updated_at"?: string | null,"id"?: string,"message_id": string,"part_no": number,"property_id": string,"provider_message_id"?: string | null,"send_error"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "body"?: string,"created_at"?: string,"created_by"?: string | null,"delivery_error_code"?: string | null,"delivery_status"?: string,"delivery_updated_at"?: string | null,"id"?: string,"message_id"?: string,"part_no"?: number,"property_id"?: string,"provider_message_id"?: string | null,"send_error"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "message_parts_message_fkey"
      columns: ["workspace_id","property_id","message_id"]
isOneToOne: false
      referencedRelation: "messages"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"messages": {
                  Row: {
                    "body": string,"channel": string,"conversation_id": string,"created_at": string,"direction": string,"from_address": string,"id": string,"media": NonNullable<Json>,"occurred_at": string,"platform_message_id": string | null,"property_id": string,"provider": string,"provider_message_id": string | null,"purpose": string | null,"redacted": (string)[],"seq": number,"to_address": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "body": string,"channel": string,"conversation_id": string,"created_at"?: string,"direction": string,"from_address": string,"id"?: string,"media"?: NonNullable<Json>,"occurred_at": string,"platform_message_id"?: string | null,"property_id": string,"provider": string,"provider_message_id"?: string | null,"purpose"?: string | null,"redacted"?: (string)[],"seq"?: never,"to_address": string,"workspace_id": string
                  }
                  Update: {
                    "body"?: string,"channel"?: string,"conversation_id"?: string,"created_at"?: string,"direction"?: string,"from_address"?: string,"id"?: string,"media"?: NonNullable<Json>,"occurred_at"?: string,"platform_message_id"?: string | null,"property_id"?: string,"provider"?: string,"provider_message_id"?: string | null,"purpose"?: string | null,"redacted"?: (string)[],"seq"?: never,"to_address"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "messages_conversation_fkey"
      columns: ["workspace_id","property_id","conversation_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"move_out_events": {
                  Row: {
                    "actor_kind": string,"actor_user_id": string | null,"created_at": string,"detail": NonNullable<Json>,"event_type": string,"id": string,"move_out_id": string,"property_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_kind": string,"actor_user_id"?: string | null,"created_at"?: string,"detail"?: NonNullable<Json>,"event_type": string,"id"?: string,"move_out_id": string,"property_id": string,"workspace_id": string
                  }
                  Update: {
                    "actor_kind"?: string,"actor_user_id"?: string | null,"created_at"?: string,"detail"?: NonNullable<Json>,"event_type"?: string,"id"?: string,"move_out_id"?: string,"property_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "move_out_events_move_out_fkey"
      columns: ["workspace_id","property_id","move_out_id"]
isOneToOne: false
      referencedRelation: "move_outs"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"move_outs": {
                  Row: {
                    "cancelled_at": string | null,"confirmed_at": string | null,"contact_address": string,"conversation_id": string | null,"created_at": string,"created_by": string | null,"earliest_valid_date": string | null,"early": boolean,"id": string,"initiated_by": string,"note": string | null,"notice_id": string | null,"property_id": string,"requested_date": string | null,"status": string,"tenancy_id": string | null,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cancelled_at"?: string | null,"confirmed_at"?: string | null,"contact_address": string,"conversation_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"earliest_valid_date"?: string | null,"early"?: boolean,"id"?: string,"initiated_by"?: string,"note"?: string | null,"notice_id"?: string | null,"property_id": string,"requested_date"?: string | null,"status"?: string,"tenancy_id"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "cancelled_at"?: string | null,"confirmed_at"?: string | null,"contact_address"?: string,"conversation_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"earliest_valid_date"?: string | null,"early"?: boolean,"id"?: string,"initiated_by"?: string,"note"?: string | null,"notice_id"?: string | null,"property_id"?: string,"requested_date"?: string | null,"status"?: string,"tenancy_id"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "move_outs_conversation_fkey"
      columns: ["workspace_id","property_id","conversation_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "move_outs_notice_fkey"
      columns: ["workspace_id","property_id","notice_id"]
isOneToOne: false
      referencedRelation: "tenancy_notices"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "move_outs_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "move_outs_tenancy_fkey"
      columns: ["workspace_id","property_id","tenancy_id"]
isOneToOne: false
      referencedRelation: "tenancies"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"notice_broadcasts": {
                  Row: {
                    "approved_at": string | null,"approved_by": string | null,"audience": NonNullable<Json>,"created_at": string,"created_by": string | null,"id": string,"kind": string,"property_id": string,"send_after": string,"status": string,"texts": NonNullable<Json>,"updated_at": string,"updated_by": string | null,"urgent": boolean,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approved_at"?: string | null,"approved_by"?: string | null,"audience": NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"id"?: string,"kind": string,"property_id": string,"send_after"?: string,"status"?: string,"texts": NonNullable<Json>,"updated_at"?: string,"updated_by"?: string | null,"urgent"?: boolean,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "approved_at"?: string | null,"approved_by"?: string | null,"audience"?: NonNullable<Json>,"created_at"?: string,"created_by"?: string | null,"id"?: string,"kind"?: string,"property_id"?: string,"send_after"?: string,"status"?: string,"texts"?: NonNullable<Json>,"updated_at"?: string,"updated_by"?: string | null,"urgent"?: boolean,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notice_broadcasts_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"notice_recipients": {
                  Row: {
                    "action_id": string | null,"broadcast_id": string,"contact_address": string,"created_at": string,"id": string,"language": string,"outcome": string,"property_id": string,"sent_at": string | null,"tenancy_id": string | null,"updated_at": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action_id"?: string | null,"broadcast_id": string,"contact_address": string,"created_at"?: string,"id"?: string,"language"?: string,"outcome"?: string,"property_id": string,"sent_at"?: string | null,"tenancy_id"?: string | null,"updated_at"?: string,"workspace_id": string
                  }
                  Update: {
                    "action_id"?: string | null,"broadcast_id"?: string,"contact_address"?: string,"created_at"?: string,"id"?: string,"language"?: string,"outcome"?: string,"property_id"?: string,"sent_at"?: string | null,"tenancy_id"?: string | null,"updated_at"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notice_recipients_broadcast_fkey"
      columns: ["workspace_id","property_id","broadcast_id"]
isOneToOne: false
      referencedRelation: "notice_broadcasts"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "notice_recipients_tenancy_fkey"
      columns: ["workspace_id","property_id","tenancy_id"]
isOneToOne: false
      referencedRelation: "tenancies"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"outbound_actions": {
                  Row: {
                    "created_at": string,"decided_at": string | null,"decided_by": string | null,"decision_note": string | null,"delivery_evidence": Json | null,"execution_key": string,"execution_started_at": string | null,"expires_at": string,"failure_code": string | null,"id": string,"kind": string,"outcome_at": string | null,"payload": NonNullable<Json>,"payload_sha256": string,"property_id": string,"proposed_at": string,"proposed_by": string | null,"proposed_by_kind": string,"provider": string | null,"provider_ref": string | null,"status": string,"subject_id": string,"subject_kind": string,"summary": string,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"decision_note"?: string | null,"delivery_evidence"?: Json | null,"execution_key"?: string,"execution_started_at"?: string | null,"expires_at": string,"failure_code"?: string | null,"id"?: string,"kind": string,"outcome_at"?: string | null,"payload": NonNullable<Json>,"payload_sha256": string,"property_id": string,"proposed_at"?: string,"proposed_by"?: string | null,"proposed_by_kind": string,"provider"?: string | null,"provider_ref"?: string | null,"status"?: string,"subject_id": string,"subject_kind": string,"summary": string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"decision_note"?: string | null,"delivery_evidence"?: Json | null,"execution_key"?: string,"execution_started_at"?: string | null,"expires_at"?: string,"failure_code"?: string | null,"id"?: string,"kind"?: string,"outcome_at"?: string | null,"payload"?: NonNullable<Json>,"payload_sha256"?: string,"property_id"?: string,"proposed_at"?: string,"proposed_by"?: string | null,"proposed_by_kind"?: string,"provider"?: string | null,"provider_ref"?: string | null,"status"?: string,"subject_id"?: string,"subject_kind"?: string,"summary"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "outbound_actions_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"owner_inbox_events": {
                  Row: {
                    "at": string,"detail": NonNullable<Json>,"id": string,"item_id": string,"kind": string,"property_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "at"?: string,"detail"?: NonNullable<Json>,"id"?: string,"item_id": string,"kind": string,"property_id": string,"workspace_id": string
                  }
                  Update: {
                    "at"?: string,"detail"?: NonNullable<Json>,"id"?: string,"item_id"?: string,"kind"?: string,"property_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "owner_inbox_events_item_fkey"
      columns: ["workspace_id","item_id"]
isOneToOne: false
      referencedRelation: "owner_inbox_items"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"owner_inbox_items": {
                  Row: {
                    "alert_count": number,"answer": Json | null,"answered_at": string | null,"answered_by": string | null,"backup_alerted_at": string | null,"contact_address": string | null,"conversation_id": string | null,"created_at": string,"created_by_agent": string,"due_at": string | null,"first_alerted_at": string | null,"id": string,"kind": string,"last_alert_error": string | null,"owner_acknowledged_at": string | null,"owner_alerted_at": string | null,"property_id": string,"status": string,"subject_id": string | null,"subject_kind": string | null,"summary": string,"tenancy_id": string | null,"tenant_promise": string | null,"updated_at": string,"urgency": string,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "alert_count"?: number,"answer"?: Json | null,"answered_at"?: string | null,"answered_by"?: string | null,"backup_alerted_at"?: string | null,"contact_address"?: string | null,"conversation_id"?: string | null,"created_at"?: string,"created_by_agent": string,"due_at"?: string | null,"first_alerted_at"?: string | null,"id"?: string,"kind": string,"last_alert_error"?: string | null,"owner_acknowledged_at"?: string | null,"owner_alerted_at"?: string | null,"property_id": string,"status"?: string,"subject_id"?: string | null,"subject_kind"?: string | null,"summary": string,"tenancy_id"?: string | null,"tenant_promise"?: string | null,"updated_at"?: string,"urgency"?: string,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "alert_count"?: number,"answer"?: Json | null,"answered_at"?: string | null,"answered_by"?: string | null,"backup_alerted_at"?: string | null,"contact_address"?: string | null,"conversation_id"?: string | null,"created_at"?: string,"created_by_agent"?: string,"due_at"?: string | null,"first_alerted_at"?: string | null,"id"?: string,"kind"?: string,"last_alert_error"?: string | null,"owner_acknowledged_at"?: string | null,"owner_alerted_at"?: string | null,"property_id"?: string,"status"?: string,"subject_id"?: string | null,"subject_kind"?: string | null,"summary"?: string,"tenancy_id"?: string | null,"tenant_promise"?: string | null,"updated_at"?: string,"urgency"?: string,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "owner_inbox_items_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"owner_phones": {
                  Row: {
                    "created_at": string,"enrol_code_hash": string | null,"enrol_expires_at": string | null,"failed_codes": number,"id": string,"last_digest_at": string | null,"locked_until": string | null,"phone": string,"status": string,"updated_at": string,"user_id": string,"verified_at": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"enrol_code_hash"?: string | null,"enrol_expires_at"?: string | null,"failed_codes"?: number,"id"?: string,"last_digest_at"?: string | null,"locked_until"?: string | null,"phone": string,"status"?: string,"updated_at"?: string,"user_id": string,"verified_at"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"enrol_code_hash"?: string | null,"enrol_expires_at"?: string | null,"failed_codes"?: number,"id"?: string,"last_digest_at"?: string | null,"locked_until"?: string | null,"phone"?: string,"status"?: string,"updated_at"?: string,"user_id"?: string,"verified_at"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "owner_phones_workspace_id_fkey"
      columns: ["workspace_id"]
isOneToOne: false
      referencedRelation: "workspaces"
      referencedColumns: ["id"]
    }
                  ]
                },"owner_reply_codes": {
                  Row: {
                    "code_hash": string,"created_at": string,"expires_at": string,"id": string,"item_id": string,"owner_phone_id": string,"payload_sha256": string | null,"property_id": string,"revoked_at": string | null,"used_at": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "code_hash": string,"created_at"?: string,"expires_at": string,"id"?: string,"item_id": string,"owner_phone_id": string,"payload_sha256"?: string | null,"property_id": string,"revoked_at"?: string | null,"used_at"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "code_hash"?: string,"created_at"?: string,"expires_at"?: string,"id"?: string,"item_id"?: string,"owner_phone_id"?: string,"payload_sha256"?: string | null,"property_id"?: string,"revoked_at"?: string | null,"used_at"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "owner_reply_codes_item_fkey"
      columns: ["workspace_id","item_id"]
isOneToOne: false
      referencedRelation: "owner_inbox_items"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "owner_reply_codes_phone_fkey"
      columns: ["workspace_id","owner_phone_id"]
isOneToOne: false
      referencedRelation: "owner_phones"
      referencedColumns: ["workspace_id","id"]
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
                },"payment_import_batches": {
                  Row: {
                    "created_at": string,"created_by": string | null,"id": string,"property_id": string,"recorded_count": number,"row_count": number,"skipped_count": number,"source_file_name": string,"source_sha256": string,"tenancy_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"property_id": string,"recorded_count": number,"row_count": number,"skipped_count": number,"source_file_name": string,"source_sha256": string,"tenancy_id": string,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"id"?: string,"property_id"?: string,"recorded_count"?: number,"row_count"?: number,"skipped_count"?: number,"source_file_name"?: string,"source_sha256"?: string,"tenancy_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "payment_import_batches_tenancy_fkey"
      columns: ["workspace_id","property_id","tenancy_id"]
isOneToOne: false
      referencedRelation: "tenancies"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"payments_received": {
                  Row: {
                    "amount_minor": number,"created_at": string,"created_by": string | null,"currency": string,"id": string,"import_batch_id": string | null,"kept_despite_similarity": boolean,"property_id": string,"received_on": string,"reference": string | null,"reversal_reason": string | null,"reversed_at": string | null,"reversed_by": string | null,"similarity_key": string,"source": string,"source_row_number": number | null,"source_transaction_id": string | null,"status": string,"tenancy_id": string,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_minor": number,"created_at"?: string,"created_by"?: string | null,"currency": string,"id"?: string,"import_batch_id"?: string | null,"kept_despite_similarity"?: boolean,"property_id": string,"received_on": string,"reference"?: string | null,"reversal_reason"?: string | null,"reversed_at"?: string | null,"reversed_by"?: string | null,"similarity_key": string,"source": string,"source_row_number"?: number | null,"source_transaction_id"?: string | null,"status"?: string,"tenancy_id": string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "amount_minor"?: number,"created_at"?: string,"created_by"?: string | null,"currency"?: string,"id"?: string,"import_batch_id"?: string | null,"kept_despite_similarity"?: boolean,"property_id"?: string,"received_on"?: string,"reference"?: string | null,"reversal_reason"?: string | null,"reversed_at"?: string | null,"reversed_by"?: string | null,"similarity_key"?: string,"source"?: string,"source_row_number"?: number | null,"source_transaction_id"?: string | null,"status"?: string,"tenancy_id"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "payments_received_batch_fkey"
      columns: ["workspace_id","property_id","import_batch_id"]
isOneToOne: false
      referencedRelation: "payment_import_batches"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "payments_received_tenancy_fkey"
      columns: ["workspace_id","property_id","tenancy_id"]
isOneToOne: false
      referencedRelation: "tenancies"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"properties": {
                  Row: {
                    "address_line1": string | null,"address_line2": string | null,"country_code": string | null,"created_at": string,"created_by": string | null,"currency": string,"external_actions_enabled": boolean,"id": string,"jurisdiction_code": string,"label": string,"locale": string | null,"locality": string | null,"management_mode": string,"postal_code": string | null,"region": string | null,"status": string,"timezone": string,"updated_at": string,"updated_by": string | null,"usage_mode": string,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "address_line1"?: string | null,"address_line2"?: string | null,"country_code"?: string | null,"created_at"?: string,"created_by"?: string | null,"currency": string,"external_actions_enabled"?: boolean,"id"?: string,"jurisdiction_code": string,"label": string,"locale"?: string | null,"locality"?: string | null,"management_mode"?: string,"postal_code"?: string | null,"region"?: string | null,"status"?: string,"timezone": string,"updated_at"?: string,"updated_by"?: string | null,"usage_mode"?: string,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "address_line1"?: string | null,"address_line2"?: string | null,"country_code"?: string | null,"created_at"?: string,"created_by"?: string | null,"currency"?: string,"external_actions_enabled"?: boolean,"id"?: string,"jurisdiction_code"?: string,"label"?: string,"locale"?: string | null,"locality"?: string | null,"management_mode"?: string,"postal_code"?: string | null,"region"?: string | null,"status"?: string,"timezone"?: string,"updated_at"?: string,"updated_by"?: string | null,"usage_mode"?: string,"version"?: number,"workspace_id"?: string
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
                },"property_agent_settings": {
                  Row: {
                    "created_at": string,"created_by": string | null,"property_id": string,"safety_policy": NonNullable<Json>,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"property_id": string,"safety_policy"?: NonNullable<Json>,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"property_id"?: string,"safety_policy"?: NonNullable<Json>,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "property_agent_settings_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: true
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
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
                },"renewal_request_events": {
                  Row: {
                    "actor_kind": string,"actor_user_id": string | null,"created_at": string,"detail": NonNullable<Json>,"event_type": string,"id": string,"property_id": string,"request_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_kind": string,"actor_user_id"?: string | null,"created_at"?: string,"detail"?: NonNullable<Json>,"event_type": string,"id"?: string,"property_id": string,"request_id": string,"workspace_id": string
                  }
                  Update: {
                    "actor_kind"?: string,"actor_user_id"?: string | null,"created_at"?: string,"detail"?: NonNullable<Json>,"event_type"?: string,"id"?: string,"property_id"?: string,"request_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "renewal_request_events_request_fkey"
      columns: ["workspace_id","property_id","request_id"]
isOneToOne: false
      referencedRelation: "renewal_requests"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"renewal_requests": {
                  Row: {
                    "contact_address": string,"conversation_id": string | null,"created_at": string,"created_by": string | null,"decided_at": string | null,"id": string,"initiated_by": string,"lease_ends_on": string | null,"owner_note": string | null,"property_id": string,"status": string,"tenancy_id": string | null,"tenant_questions": string | null,"term_wanted": string | null,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "contact_address": string,"conversation_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"decided_at"?: string | null,"id"?: string,"initiated_by"?: string,"lease_ends_on"?: string | null,"owner_note"?: string | null,"property_id": string,"status"?: string,"tenancy_id"?: string | null,"tenant_questions"?: string | null,"term_wanted"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "contact_address"?: string,"conversation_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"decided_at"?: string | null,"id"?: string,"initiated_by"?: string,"lease_ends_on"?: string | null,"owner_note"?: string | null,"property_id"?: string,"status"?: string,"tenancy_id"?: string | null,"tenant_questions"?: string | null,"term_wanted"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "renewal_requests_conversation_fkey"
      columns: ["workspace_id","property_id","conversation_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "renewal_requests_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "renewal_requests_tenancy_fkey"
      columns: ["workspace_id","property_id","tenancy_id"]
isOneToOne: false
      referencedRelation: "tenancies"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"review_flags": {
                  Row: {
                    "contact_address": string,"created_at": string,"created_by": string | null,"endpoint_id": string,"id": string,"property_id": string,"provider_message_id": string | null,"reason": string,"resolved_at": string | null,"status": string,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "contact_address": string,"created_at"?: string,"created_by"?: string | null,"endpoint_id": string,"id"?: string,"property_id": string,"provider_message_id"?: string | null,"reason": string,"resolved_at"?: string | null,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "contact_address"?: string,"created_at"?: string,"created_by"?: string | null,"endpoint_id"?: string,"id"?: string,"property_id"?: string,"provider_message_id"?: string | null,"reason"?: string,"resolved_at"?: string | null,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "review_flags_endpoint_fkey"
      columns: ["workspace_id","property_id","endpoint_id"]
isOneToOne: false
      referencedRelation: "channel_endpoints"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"safety_incident_events": {
                  Row: {
                    "created_at": string,"event_type": string,"id": string,"incident_id": string,"occurred_at": string,"payload": NonNullable<Json>,"property_id": string,"seq": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"event_type": string,"id"?: string,"incident_id": string,"occurred_at": string,"payload"?: NonNullable<Json>,"property_id": string,"seq"?: never,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"event_type"?: string,"id"?: string,"incident_id"?: string,"occurred_at"?: string,"payload"?: NonNullable<Json>,"property_id"?: string,"seq"?: never,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "safety_incident_events_incident_fkey"
      columns: ["workspace_id","property_id","incident_id"]
isOneToOne: false
      referencedRelation: "safety_incidents"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"safety_incidents": {
                  Row: {
                    "acknowledged_at": string | null,"backup_alerted": boolean,"closed_at": string | null,"contact_address": string,"conversation_id": string | null,"created_at": string,"created_by": string | null,"dispatched": boolean,"id": string,"kinds": (string)[],"last_round_at": string | null,"last_tenant_text_at": string,"opened_at": string,"owner_realerted": boolean,"property_id": string,"rounds": number,"signals": (string)[],"status": string,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "acknowledged_at"?: string | null,"backup_alerted"?: boolean,"closed_at"?: string | null,"contact_address": string,"conversation_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"dispatched"?: boolean,"id"?: string,"kinds"?: (string)[],"last_round_at"?: string | null,"last_tenant_text_at": string,"opened_at": string,"owner_realerted"?: boolean,"property_id": string,"rounds"?: number,"signals"?: (string)[],"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "acknowledged_at"?: string | null,"backup_alerted"?: boolean,"closed_at"?: string | null,"contact_address"?: string,"conversation_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"dispatched"?: boolean,"id"?: string,"kinds"?: (string)[],"last_round_at"?: string | null,"last_tenant_text_at"?: string,"opened_at"?: string,"owner_realerted"?: boolean,"property_id"?: string,"rounds"?: number,"signals"?: (string)[],"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "safety_incidents_conversation_fkey"
      columns: ["workspace_id","property_id","conversation_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "safety_incidents_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"screening_criteria_sets": {
                  Row: {
                    "created_at": string,"created_by": string,"criteria": NonNullable<Json>,"id": string,"property_id": string,"published_at": string | null,"published_by": string | null,"status": string,"updated_at": string,"updated_by": string | null,"version": number,"version_no": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"criteria": NonNullable<Json>,"id"?: string,"property_id": string,"published_at"?: string | null,"published_by"?: string | null,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"version_no": number,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"criteria"?: NonNullable<Json>,"id"?: string,"property_id"?: string,"published_at"?: string | null,"published_by"?: string | null,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"version_no"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "screening_criteria_sets_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"screening_decisions": {
                  Row: {
                    "application_id": string,"conditions": (string)[],"decided_at": string,"decided_by": string,"departure": boolean,"departure_reason": string | null,"evaluation_id": string,"id": string,"non_screening_reason": string | null,"outcome": string,"property_id": string,"reason_keys": (string)[],"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "application_id": string,"conditions"?: (string)[],"decided_at"?: string,"decided_by": string,"departure": boolean,"departure_reason"?: string | null,"evaluation_id": string,"id"?: string,"non_screening_reason"?: string | null,"outcome": string,"property_id": string,"reason_keys"?: (string)[],"workspace_id": string
                  }
                  Update: {
                    "application_id"?: string,"conditions"?: (string)[],"decided_at"?: string,"decided_by"?: string,"departure"?: boolean,"departure_reason"?: string | null,"evaluation_id"?: string,"id"?: string,"non_screening_reason"?: string | null,"outcome"?: string,"property_id"?: string,"reason_keys"?: (string)[],"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "screening_decisions_application_fkey"
      columns: ["workspace_id","property_id","application_id"]
isOneToOne: false
      referencedRelation: "applications"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "screening_decisions_evaluation_fkey"
      columns: ["workspace_id","property_id","evaluation_id"]
isOneToOne: false
      referencedRelation: "screening_evaluations"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"screening_evaluations": {
                  Row: {
                    "application_id": string,"as_of": string,"created_at": string,"created_by": string,"criteria_set_id": string,"id": string,"property_id": string,"recommendation": string,"results": NonNullable<Json>,"summary": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "application_id": string,"as_of": string,"created_at"?: string,"created_by": string,"criteria_set_id": string,"id"?: string,"property_id": string,"recommendation": string,"results": NonNullable<Json>,"summary": string,"workspace_id": string
                  }
                  Update: {
                    "application_id"?: string,"as_of"?: string,"created_at"?: string,"created_by"?: string,"criteria_set_id"?: string,"id"?: string,"property_id"?: string,"recommendation"?: string,"results"?: NonNullable<Json>,"summary"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "screening_evaluations_application_fkey"
      columns: ["workspace_id","property_id","application_id"]
isOneToOne: false
      referencedRelation: "applications"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "screening_evaluations_criteria_fkey"
      columns: ["workspace_id","property_id","criteria_set_id"]
isOneToOne: false
      referencedRelation: "screening_criteria_sets"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"sms_consent_events": {
                  Row: {
                    "contact_address": string,"created_at": string,"endpoint_id": string,"id": string,"method": string,"occurred_at": string,"property_id": string,"seq": number,"source_message_id": string | null,"status": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "contact_address": string,"created_at"?: string,"endpoint_id": string,"id"?: string,"method": string,"occurred_at": string,"property_id": string,"seq"?: never,"source_message_id"?: string | null,"status": string,"workspace_id": string
                  }
                  Update: {
                    "contact_address"?: string,"created_at"?: string,"endpoint_id"?: string,"id"?: string,"method"?: string,"occurred_at"?: string,"property_id"?: string,"seq"?: never,"source_message_id"?: string | null,"status"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "sms_consent_events_endpoint_fkey"
      columns: ["workspace_id","property_id","endpoint_id"]
isOneToOne: false
      referencedRelation: "channel_endpoints"
      referencedColumns: ["workspace_id","property_id","id"]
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
                },"tenancies": {
                  Row: {
                    "activated_at": string | null,"activated_by": string | null,"created_at": string,"created_by": string | null,"end_on": string | null,"end_reason": string | null,"ended_on": string | null,"id": string,"label": string,"property_id": string,"scope": string,"start_on": string | null,"status": string,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "activated_at"?: string | null,"activated_by"?: string | null,"created_at"?: string,"created_by"?: string | null,"end_on"?: string | null,"end_reason"?: string | null,"ended_on"?: string | null,"id"?: string,"label": string,"property_id": string,"scope"?: string,"start_on"?: string | null,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "activated_at"?: string | null,"activated_by"?: string | null,"created_at"?: string,"created_by"?: string | null,"end_on"?: string | null,"end_reason"?: string | null,"ended_on"?: string | null,"id"?: string,"label"?: string,"property_id"?: string,"scope"?: string,"start_on"?: string | null,"status"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tenancies_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    }
                  ]
                },"tenancy_bonds": {
                  Row: {
                    "amount_minor": number,"created_at": string,"created_by": string | null,"currency": string,"evidence_document_id": string | null,"id": string,"lodged_on": string | null,"note": string | null,"property_id": string,"reference": string | null,"status": string,"tenancy_id": string,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount_minor": number,"created_at"?: string,"created_by"?: string | null,"currency": string,"evidence_document_id"?: string | null,"id"?: string,"lodged_on"?: string | null,"note"?: string | null,"property_id": string,"reference"?: string | null,"status": string,"tenancy_id": string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "amount_minor"?: number,"created_at"?: string,"created_by"?: string | null,"currency"?: string,"evidence_document_id"?: string | null,"id"?: string,"lodged_on"?: string | null,"note"?: string | null,"property_id"?: string,"reference"?: string | null,"status"?: string,"tenancy_id"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tenancy_bonds_document_fkey"
      columns: ["workspace_id","property_id","evidence_document_id"]
isOneToOne: false
      referencedRelation: "documents"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "tenancy_bonds_tenancy_fkey"
      columns: ["workspace_id","property_id","tenancy_id"]
isOneToOne: false
      referencedRelation: "tenancies"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"tenancy_notices": {
                  Row: {
                    "created_at": string,"created_by": string | null,"document_id": string | null,"ends_on": string,"given_by": string,"given_on": string,"id": string,"property_id": string,"reason": string | null,"served_by": string | null,"status": string,"tenancy_id": string,"updated_at": string,"updated_by": string | null,"version": number,"withdrawn_on": string | null,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"document_id"?: string | null,"ends_on": string,"given_by": string,"given_on": string,"id"?: string,"property_id": string,"reason"?: string | null,"served_by"?: string | null,"status"?: string,"tenancy_id": string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"withdrawn_on"?: string | null,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"document_id"?: string | null,"ends_on"?: string,"given_by"?: string,"given_on"?: string,"id"?: string,"property_id"?: string,"reason"?: string | null,"served_by"?: string | null,"status"?: string,"tenancy_id"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"withdrawn_on"?: string | null,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tenancy_notices_document_fkey"
      columns: ["workspace_id","property_id","document_id"]
isOneToOne: false
      referencedRelation: "documents"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "tenancy_notices_tenancy_fkey"
      columns: ["workspace_id","property_id","tenancy_id"]
isOneToOne: false
      referencedRelation: "tenancies"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"tenancy_participants": {
                  Row: {
                    "created_at": string,"created_by": string | null,"effective_from": string,"effective_to": string | null,"id": string,"introduced_by_lease_version_id": string,"party_id": string,"property_id": string,"role": string,"status": string,"tenancy_id": string,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"effective_from": string,"effective_to"?: string | null,"id"?: string,"introduced_by_lease_version_id": string,"party_id": string,"property_id": string,"role": string,"status"?: string,"tenancy_id": string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"effective_from"?: string,"effective_to"?: string | null,"id"?: string,"introduced_by_lease_version_id"?: string,"party_id"?: string,"property_id"?: string,"role"?: string,"status"?: string,"tenancy_id"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tenancy_participants_lease_fkey"
      columns: ["workspace_id","property_id","introduced_by_lease_version_id"]
isOneToOne: false
      referencedRelation: "lease_versions"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "tenancy_participants_party_fkey"
      columns: ["workspace_id","party_id"]
isOneToOne: false
      referencedRelation: "parties"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "tenancy_participants_tenancy_fkey"
      columns: ["workspace_id","property_id","tenancy_id"]
isOneToOne: false
      referencedRelation: "tenancies"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"tenancy_space_rights": {
                  Row: {
                    "created_at": string,"created_by": string | null,"effective_from": string,"effective_to": string | null,"id": string,"kind": string,"note": string | null,"property_id": string,"space_id": string,"status": string,"tenancy_id": string,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by"?: string | null,"effective_from": string,"effective_to"?: string | null,"id"?: string,"kind": string,"note"?: string | null,"property_id": string,"space_id": string,"status"?: string,"tenancy_id": string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string | null,"effective_from"?: string,"effective_to"?: string | null,"id"?: string,"kind"?: string,"note"?: string | null,"property_id"?: string,"space_id"?: string,"status"?: string,"tenancy_id"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tenancy_space_rights_space_fkey"
      columns: ["workspace_id","property_id","space_id"]
isOneToOne: false
      referencedRelation: "spaces"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "tenancy_space_rights_tenancy_fkey"
      columns: ["workspace_id","property_id","tenancy_id"]
isOneToOne: false
      referencedRelation: "tenancies"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"tenant_complaint_events": {
                  Row: {
                    "actor_kind": string,"actor_user_id": string | null,"complaint_id": string,"created_at": string,"detail": NonNullable<Json>,"event_type": string,"id": string,"property_id": string,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_kind": string,"actor_user_id"?: string | null,"complaint_id": string,"created_at"?: string,"detail"?: NonNullable<Json>,"event_type": string,"id"?: string,"property_id": string,"workspace_id": string
                  }
                  Update: {
                    "actor_kind"?: string,"actor_user_id"?: string | null,"complaint_id"?: string,"created_at"?: string,"detail"?: NonNullable<Json>,"event_type"?: string,"id"?: string,"property_id"?: string,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tenant_complaint_events_complaint_fkey"
      columns: ["workspace_id","property_id","complaint_id"]
isOneToOne: false
      referencedRelation: "tenant_complaints"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"tenant_complaints": {
                  Row: {
                    "category": string,"contact_address": string,"conversation_id": string | null,"created_at": string,"created_by": string | null,"happening_now": boolean,"id": string,"last_reported_at": string,"location": string | null,"opened_at": string,"property_id": string,"protected_until": string,"report_count": number,"resolution_note": string | null,"resolved_at": string | null,"status": string,"summary": string,"tenancy_id": string | null,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "category": string,"contact_address": string,"conversation_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"happening_now"?: boolean,"id"?: string,"last_reported_at"?: string,"location"?: string | null,"opened_at"?: string,"property_id": string,"protected_until": string,"report_count"?: number,"resolution_note"?: string | null,"resolved_at"?: string | null,"status"?: string,"summary": string,"tenancy_id"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "category"?: string,"contact_address"?: string,"conversation_id"?: string | null,"created_at"?: string,"created_by"?: string | null,"happening_now"?: boolean,"id"?: string,"last_reported_at"?: string,"location"?: string | null,"opened_at"?: string,"property_id"?: string,"protected_until"?: string,"report_count"?: number,"resolution_note"?: string | null,"resolved_at"?: string | null,"status"?: string,"summary"?: string,"tenancy_id"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "tenant_complaints_conversation_fkey"
      columns: ["workspace_id","property_id","conversation_id"]
isOneToOne: false
      referencedRelation: "conversations"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "tenant_complaints_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "tenant_complaints_tenancy_fkey"
      columns: ["workspace_id","property_id","tenancy_id"]
isOneToOne: false
      referencedRelation: "tenancies"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"vacancies": {
                  Row: {
                    "available_from": string,"created_at": string,"created_by": string,"criteria_set_id": string,"id": string,"label": string,"max_applications": number,"monthly_rent_minor": number,"property_id": string,"space_id": string | null,"status": string,"token_hash": string,"updated_at": string,"updated_by": string | null,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "available_from": string,"created_at"?: string,"created_by": string,"criteria_set_id": string,"id"?: string,"label": string,"max_applications"?: number,"monthly_rent_minor": number,"property_id": string,"space_id"?: string | null,"status"?: string,"token_hash": string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "available_from"?: string,"created_at"?: string,"created_by"?: string,"criteria_set_id"?: string,"id"?: string,"label"?: string,"max_applications"?: number,"monthly_rent_minor"?: number,"property_id"?: string,"space_id"?: string | null,"status"?: string,"token_hash"?: string,"updated_at"?: string,"updated_by"?: string | null,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "vacancies_criteria_fkey"
      columns: ["workspace_id","property_id","criteria_set_id"]
isOneToOne: false
      referencedRelation: "screening_criteria_sets"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "vacancies_property_fkey"
      columns: ["workspace_id","property_id"]
isOneToOne: false
      referencedRelation: "properties"
      referencedColumns: ["workspace_id","id"]
    },{
      foreignKeyName: "vacancies_space_fkey"
      columns: ["workspace_id","property_id","space_id"]
isOneToOne: false
      referencedRelation: "spaces"
      referencedColumns: ["workspace_id","property_id","id"]
    }
                  ]
                },"verified_facts": {
                  Row: {
                    "created_at": string,"effective_from": string | null,"effective_to": string | null,"field_key": string,"id": string,"lease_version_id": string | null,"property_id": string,"proposal_id": string,"status": string,"subject_kind": string,"supersedes_id": string | null,"updated_at": string,"updated_by": string | null,"value_json": NonNullable<Json>,"value_type": string,"verified_at": string,"verified_by": string,"version": number,"workspace_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"effective_from"?: string | null,"effective_to"?: string | null,"field_key": string,"id"?: string,"lease_version_id"?: string | null,"property_id": string,"proposal_id": string,"status"?: string,"subject_kind": string,"supersedes_id"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"value_json": NonNullable<Json>,"value_type": string,"verified_at"?: string,"verified_by": string,"version"?: number,"workspace_id": string
                  }
                  Update: {
                    "created_at"?: string,"effective_from"?: string | null,"effective_to"?: string | null,"field_key"?: string,"id"?: string,"lease_version_id"?: string | null,"property_id"?: string,"proposal_id"?: string,"status"?: string,"subject_kind"?: string,"supersedes_id"?: string | null,"updated_at"?: string,"updated_by"?: string | null,"value_json"?: NonNullable<Json>,"value_type"?: string,"verified_at"?: string,"verified_by"?: string,"version"?: number,"workspace_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "verified_facts_lease_fkey"
      columns: ["workspace_id","property_id","lease_version_id"]
isOneToOne: false
      referencedRelation: "lease_versions"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "verified_facts_proposal_fkey"
      columns: ["workspace_id","property_id","proposal_id"]
isOneToOne: false
      referencedRelation: "fact_proposals"
      referencedColumns: ["workspace_id","property_id","id"]
    },{
      foreignKeyName: "verified_facts_supersedes_fkey"
      columns: ["workspace_id","property_id","supersedes_id"]
isOneToOne: false
      referencedRelation: "verified_facts"
      referencedColumns: ["workspace_id","property_id","id"]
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
            "activate_tenancy":
{ Args: { "p_correlation_id"?: string,"p_expected_tenancy_version": number,"p_lease_version_id": string,"p_scope"?: string }; Returns: Json
                           },
"admin_create_property":
{ Args: { "p_currency": string,"p_jurisdiction_code": string,"p_label": string,"p_timezone": string,"p_workspace_id": string }; Returns: {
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
"locale": string | null,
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
"agent_append_consent":
{ Args: { "p_address": string,"p_at": string,"p_endpoint_id": string,"p_method": string,"p_source_message_id": string,"p_status": string }; Returns: string
                           },
"agent_append_legal_event":
{ Args: { "p_event": Json,"p_property_id": string }; Returns: string
                           },
"agent_approved_outbound_actions":
{ Args: { "p_property_id": string }; Returns: Json
                           },
"agent_begin_outbound_action":
{ Args: { "p_action_id": string,"p_payload_sha256": string,"p_provider": string }; Returns: Json
                           },
"agent_cancel_move_out":
{ Args: { "p_contact": string,"p_move_out_id": string,"p_property_id": string }; Returns: Json
                           },
"agent_claim_extraction":
{ Args: { "p_worker": string }; Returns: Json
                           },
"agent_close_owner_item":
{ Args: { "p_item_id": string,"p_property_id": string,"p_status": string }; Returns: Json
                           },
"agent_complaint_status":
{ Args: { "p_complaint_id": string,"p_contact": string,"p_property_id": string }; Returns: Json
                           },
"agent_confirm_owner_phone":
{ Args: { "p_code": string,"p_phone": string,"p_property_id": string }; Returns: Json
                           },
"agent_consent_form":
{ Args: { "p_property_id": string,"p_token_hash": string }; Returns: Json
                           },
"agent_consent_history":
{ Args: { "p_address": string,"p_endpoint_id": string }; Returns: Json
                           },
"agent_consent_requests_needing_form":
{ Args: { "p_property_id": string }; Returns: Json
                           },
"agent_current_lease":
{ Args: { "p_property_id": string }; Returns: Json
                           },
"agent_expire_outbound_actions":
{ Args: { "p_property_id": string }; Returns: number
                           },
"agent_fail_claimed_extraction":
{ Args: { "p_attempt": number,"p_error_code": string,"p_run_id": string }; Returns: {
              "attempts": number,
"created_at": string,
"document_id": string,
"error_code": string | null,
"extraction_kind": string,
"extractor_id": string | null,
"extractor_version": string | null,
"finished_at": string | null,
"id": string,
"lease_version_id": string | null,
"model": string | null,
"property_id": string,
"requested_at": string,
"requested_by": string | null,
"rule_set_id": string | null,
"started_at": string | null,
"status": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"warnings": NonNullable<Json>,
"worker": string | null,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "extraction_runs"
        isOneToOne: true
        isSetofReturn: false
      } },
"agent_fail_extraction":
{ Args: { "p_error_code": string,"p_run_id": string }; Returns: {
              "attempts": number,
"created_at": string,
"document_id": string,
"error_code": string | null,
"extraction_kind": string,
"extractor_id": string | null,
"extractor_version": string | null,
"finished_at": string | null,
"id": string,
"lease_version_id": string | null,
"model": string | null,
"property_id": string,
"requested_at": string,
"requested_by": string | null,
"rule_set_id": string | null,
"started_at": string | null,
"status": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"warnings": NonNullable<Json>,
"worker": string | null,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "extraction_runs"
        isOneToOne: true
        isSetofReturn: false
      } },
"agent_find_dispatch":
{ Args: { "p_lookup": Json,"p_property_id": string }; Returns: Json
                           },
"agent_finish_claimed_extraction":
{ Args: { "p_attempt": number,"p_extracted_by": Json,"p_rule_set_id": string,"p_run_id": string,"p_sections"?: Json,"p_terms": Json,"p_warnings"?: Json }; Returns: {
              "attempts": number,
"created_at": string,
"document_id": string,
"error_code": string | null,
"extraction_kind": string,
"extractor_id": string | null,
"extractor_version": string | null,
"finished_at": string | null,
"id": string,
"lease_version_id": string | null,
"model": string | null,
"property_id": string,
"requested_at": string,
"requested_by": string | null,
"rule_set_id": string | null,
"started_at": string | null,
"status": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"warnings": NonNullable<Json>,
"worker": string | null,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "extraction_runs"
        isOneToOne: true
        isSetofReturn: false
      } },
"agent_finish_lease_extraction":
{ Args: { "p_extracted_by": Json,"p_rule_set_id": string,"p_run_id": string,"p_sections"?: Json,"p_terms": Json,"p_warnings"?: Json }; Returns: {
              "attempts": number,
"created_at": string,
"document_id": string,
"error_code": string | null,
"extraction_kind": string,
"extractor_id": string | null,
"extractor_version": string | null,
"finished_at": string | null,
"id": string,
"lease_version_id": string | null,
"model": string | null,
"property_id": string,
"requested_at": string,
"requested_by": string | null,
"rule_set_id": string | null,
"started_at": string | null,
"status": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"warnings": NonNullable<Json>,
"worker": string | null,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "extraction_runs"
        isOneToOne: true
        isSetofReturn: false
      } },
"agent_finish_outbound_action":
{ Args: { "p_action_id": string,"p_evidence"?: Json,"p_failure_code"?: string,"p_outcome": string,"p_provider_ref"?: string }; Returns: Json
                           },
"agent_flag_for_review":
{ Args: { "p_address": string,"p_endpoint_id": string,"p_provider_message_id"?: string,"p_reason": string }; Returns: string
                           },
"agent_issue_owner_code":
{ Args: { "p_item_id": string,"p_owner_phone_id": string,"p_property_id": string }; Returns: Json
                           },
"agent_lease_rules":
{ Args: { "p_property_id": string }; Returns: Json
                           },
"agent_lease_sections":
{ Args: { "p_property_id": string,"p_topic"?: string }; Returns: Json
                           },
"agent_lease_terms":
{ Args: { "p_property_id": string }; Returns: Json
                           },
"agent_legal_events":
{ Args: { "p_case_id"?: string,"p_contact"?: string,"p_open_only"?: boolean,"p_property_id": string }; Returns: Json
                           },
"agent_load_conversation":
{ Args: { "p_address": string,"p_endpoint_id": string }; Returns: Json
                           },
"agent_maintenance_contacts":
{ Args: { "p_include_archived"?: boolean,"p_workspace_id": string }; Returns: Json
                           },
"agent_maintenance_contacts_for":
{ Args: { "p_at"?: string,"p_category": string,"p_property_id": string,"p_urgency": string }; Returns: Json
                           },
"agent_maintenance_dispatches":
{ Args: { "p_property_id": string,"p_request_id"?: string }; Returns: Json
                           },
"agent_maintenance_photos":
{ Args: { "p_property_id": string,"p_request_id": string }; Returns: Json
                           },
"agent_mandate_approve_outbound_action":
{ Args: { "p_action_id": string }; Returns: Json
                           },
"agent_mark_inbound_seen":
{ Args: { "p_endpoint_id": string,"p_provider_message_id": string }; Returns: boolean
                           },
"agent_mark_owner_digest":
{ Args: { "p_owner_phone_id": string,"p_property_id": string }; Returns: undefined
                           },
"agent_move_out_status":
{ Args: { "p_contact": string,"p_move_out_id": string,"p_property_id": string }; Returns: Json
                           },
"agent_open_complaint":
{ Args: { "p_complaint": Json,"p_property_id": string }; Returns: Json
                           },
"agent_open_dispatch":
{ Args: { "p_dispatch": Json,"p_property_id": string,"p_request_id": string }; Returns: Json
                           },
"agent_open_move_out":
{ Args: { "p_move": Json,"p_property_id": string }; Returns: Json
                           },
"agent_open_owner_item":
{ Args: { "p_item": Json,"p_property_id": string }; Returns: Json
                           },
"agent_open_renewal_request":
{ Args: { "p_property_id": string,"p_request": Json }; Returns: Json
                           },
"agent_owner_approvers":
{ Args: { "p_property_id": string }; Returns: Json
                           },
"agent_owner_close_drafted":
{ Args: { "p_property_id": string }; Returns: number
                           },
"agent_owner_code_item":
{ Args: { "p_code": string,"p_owner_phone_id": string,"p_property_id": string }; Returns: Json
                           },
"agent_owner_decide":
{ Args: { "p_code": string,"p_correlation_id"?: string,"p_decision": string,"p_owner_phone_id": string,"p_property_id": string,"p_text"?: string }; Returns: Json
                           },
"agent_owner_digest":
{ Args: { "p_property_id": string,"p_since": string }; Returns: Json
                           },
"agent_owner_digest_recipients":
{ Args: { "p_property_id": string }; Returns: Json
                           },
"agent_owner_item_answer":
{ Args: { "p_item_id": string,"p_property_id": string }; Returns: Json
                           },
"agent_owner_open_items":
{ Args: { "p_property_id": string }; Returns: Json
                           },
"agent_owner_sender":
{ Args: { "p_phone": string,"p_property_id": string }; Returns: Json
                           },
"agent_owner_snapshot":
{ Args: { "p_property_id": string }; Returns: Json
                           },
"agent_property_context":
{ Args: { "p_property_id": string }; Returns: Json
                           },
"agent_propose_consent_form":
{ Args: { "p_payload": Json,"p_request_id": string,"p_summary": string,"p_token_hash": string }; Returns: Json
                           },
"agent_propose_outbound_action":
{ Args: { "p_expires_at"?: string,"p_kind": string,"p_payload": Json,"p_property_id": string,"p_subject_id": string,"p_subject_kind": string,"p_summary": string }; Returns: Json
                           },
"agent_purge_raw_payloads":
{ Args: { "p_older_than_days"?: number }; Returns: number
                           },
"agent_recent_notice":
{ Args: { "p_contact": string,"p_property_id": string }; Returns: Json
                           },
"agent_record_delivery":
{ Args: { "p_at": string,"p_endpoint_id": string,"p_error_code": string,"p_provider_message_id": string,"p_status": string }; Returns: boolean
                           },
"agent_record_inbound":
{ Args: { "p_endpoint_id": string,"p_message": Json,"p_raw"?: Json }; Returns: Json
                           },
"agent_record_maintenance_proposal":
{ Args: { "p_property_id": string,"p_proposal": Json,"p_proposal_version": number,"p_request_id": string }; Returns: boolean
                           },
"agent_record_outbound":
{ Args: { "p_endpoint_id": string,"p_message": Json,"p_parts": Json }; Returns: string
                           },
"agent_record_owner_alert":
{ Args: { "p_error"?: string,"p_item_id": string,"p_property_id": string,"p_recipient": string,"p_sent": boolean }; Returns: Json
                           },
"agent_record_renewal_reply":
{ Args: { "p_contact": string,"p_property_id": string,"p_reply": string,"p_request_id": string }; Returns: Json
                           },
"agent_register_endpoint":
{ Args: { "p_address": string,"p_channel": string,"p_label"?: string,"p_property_id": string,"p_provider": string }; Returns: {
              "address": string,
"channel": string,
"created_at": string,
"created_by": string | null,
"id": string,
"label": string | null,
"property_id": string,
"provider": string,
"status": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "channel_endpoints"
        isOneToOne: true
        isSetofReturn: false
      } },
"agent_renewal_status":
{ Args: { "p_contact": string,"p_property_id": string,"p_request_id": string }; Returns: Json
                           },
"agent_request_consent":
{ Args: { "p_contact": string,"p_conversation_id"?: string,"p_language"?: string,"p_property_id": string,"p_request_type": string,"p_summary": string }; Returns: Json
                           },
"agent_reserve_model_budget":
{ Args: { "p_budget_id": string,"p_estimate_micros": number,"p_model": string,"p_operation": string }; Returns: string
                           },
"agent_resolve_endpoint":
{ Args: { "p_address": string,"p_channel": string,"p_provider": string }; Returns: Json
                           },
"agent_retire_contact":
{ Args: { "p_channel": string,"p_property_id": string,"p_role": string }; Returns: number
                           },
"agent_review_lease_rules":
{ Args: { "p_reviewer_label": string,"p_rule_keys": (string)[],"p_rule_set_id": string,"p_status": string }; Returns: number
                           },
"agent_safety_incidents":
{ Args: { "p_contact"?: string,"p_incident_id"?: string,"p_not_closed"?: boolean,"p_property_id": string }; Returns: Json
                           },
"agent_save_conversation":
{ Args: { "p_agent_state": Json,"p_conversation_id": string,"p_expected_version": number,"p_last_responder": string }; Returns: number
                           },
"agent_save_lease_rules":
{ Args: { "p_extracted_at": string,"p_extracted_by": Json,"p_lease_version_id": string,"p_rules": Json }; Returns: string
                           },
"agent_save_maintenance_contact":
{ Args: { "p_contact": Json,"p_expected_version"?: number,"p_workspace_id": string }; Returns: Json
                           },
"agent_save_maintenance_photo":
{ Args: { "p_photo": Json,"p_property_id": string,"p_request_id": string }; Returns: Json
                           },
"agent_save_maintenance_request":
{ Args: { "p_contact": string,"p_conversation_id"?: string,"p_property_id": string,"p_request": Json }; Returns: number
                           },
"agent_save_safety_incident":
{ Args: { "p_conversation_id"?: string,"p_expected_version"?: number,"p_incident": Json,"p_property_id": string }; Returns: number
                           },
"agent_set_contact":
{ Args: { "p_address": string,"p_channel": string,"p_label"?: string,"p_property_id": string,"p_role": string }; Returns: {
              "address": string,
"channel": string,
"created_at": string,
"created_by": string | null,
"id": string,
"label": string | null,
"language": string | null,
"party_id": string | null,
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
        to: "channel_contacts"
        isOneToOne: true
        isSetofReturn: false
      } },
"agent_set_owner_phone_status":
{ Args: { "p_owner_phone_id": string,"p_property_id": string,"p_status": string }; Returns: Json
                           },
"agent_set_safety_policy":
{ Args: { "p_policy": Json,"p_property_id": string }; Returns: {
              "created_at": string,
"created_by": string | null,
"property_id": string,
"safety_policy": NonNullable<Json>,
"updated_at": string,
"updated_by": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "property_agent_settings"
        isOneToOne: true
        isSetofReturn: false
      } },
"agent_settle_model_budget":
{ Args: { "p_actual_micros"?: number,"p_reservation_id": string }; Returns: undefined
                           },
"agent_sign_consent_form":
{ Args: { "p_agreement_sha256": string,"p_answers": Json,"p_ip"?: string,"p_property_id": string,"p_signer_name": string,"p_token_hash": string,"p_user_agent"?: string }; Returns: Json
                           },
"agent_sweep_stuck_dispatches":
{ Args: { "p_property_id": string,"p_stale_minutes"?: number }; Returns: Json
                           },
"agent_sync_owner_approvals":
{ Args: { "p_property_id": string }; Returns: number
                           },
"agent_update_dispatch":
{ Args: { "p_deadline_at"?: string,"p_detail"?: Json,"p_dispatch_id": string,"p_event": string,"p_expected_version": number,"p_status": string,"p_visit"?: Json }; Returns: Json
                           },
"agent_verify_document":
{ Args: { "p_document_id": string,"p_ok": boolean,"p_rejection_code"?: string }; Returns: {
              "byte_size": number,
"created_at": string,
"created_by": string | null,
"document_kind": string,
"finalized_at": string | null,
"id": string,
"ingestion_state": string,
"media_type": string,
"object_key": string,
"original_name": string,
"property_id": string,
"rejection_code": string | null,
"scan_status": string,
"sha256": string,
"source_kind": string,
"updated_at": string,
"updated_by": string | null,
"verified_at": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "documents"
        isOneToOne: true
        isSetofReturn: false
      } },
"answer_renewal_request":
{ Args: { "p_correlation_id"?: string,"p_note"?: string,"p_request_id": string,"p_status": string }; Returns: Json
                           },
"applicant_add_person":
{ Args: { "p_full_name": string,"p_role": string,"p_token": string }; Returns: Json
                           },
"applicant_consent":
{ Args: { "p_consent_text_sha256": string,"p_token": string,"p_typed_name": string }; Returns: Json
                           },
"applicant_finalize_document":
{ Args: { "p_document_id": string,"p_token": string }; Returns: Json
                           },
"applicant_request_accommodation":
{ Args: { "p_note": string,"p_token": string }; Returns: Json
                           },
"applicant_reserve_document":
{ Args: { "p_byte_size": number,"p_doc_type": string,"p_file_name": string,"p_media_type": string,"p_sha256": string,"p_token": string }; Returns: Json
                           },
"applicant_save_answers":
{ Args: { "p_answers": Json,"p_token": string }; Returns: Json
                           },
"applicant_start":
{ Args: { "p_application_token": string,"p_email": string,"p_full_name": string,"p_language": string,"p_phone": string,"p_vacancy_token": string }; Returns: Json
                           },
"applicant_submit":
{ Args: { "p_token": string }; Returns: Json
                           },
"applicant_vacancy":
{ Args: { "p_vacancy_token": string }; Returns: Json
                           },
"applicant_view":
{ Args: { "p_token": string }; Returns: Json
                           },
"applicant_withdraw":
{ Args: { "p_token": string }; Returns: Json
                           },
"approve_notice_broadcast":
{ Args: { "p_broadcast_id": string,"p_correlation_id"?: string,"p_text_sha256": Json }; Returns: Json
                           },
"cancel_notice_broadcast":
{ Args: { "p_broadcast_id": string,"p_correlation_id"?: string }; Returns: Json
                           },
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
"close_move_out":
{ Args: { "p_correlation_id"?: string,"p_move_out_id": string,"p_note"?: string,"p_status": string }; Returns: Json
                           },
"close_vacancy":
{ Args: { "p_correlation_id"?: string,"p_status": string,"p_vacancy_id": string }; Returns: Json
                           },
"confirm_move_out_notice":
{ Args: { "p_correlation_id"?: string,"p_ends_on": string,"p_given_on": string,"p_move_out_id": string,"p_tenancy_id": string }; Returns: Json
                           },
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
"create_notice_broadcast":
{ Args: { "p_audience": Json,"p_correlation_id"?: string,"p_kind": string,"p_property_id": string,"p_send_after"?: string,"p_texts": Json,"p_urgent"?: boolean }; Returns: Json
                           },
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
"locale": string | null,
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
"decide_application":
{ Args: { "p_application_id": string,"p_conditions": (string)[],"p_correlation_id"?: string,"p_departure_reason": string,"p_evaluation_id": string,"p_non_screening_reason": string,"p_notice_body": string,"p_outcome": string,"p_reason_keys": (string)[] }; Returns: Json
                           },
"decide_case_quote":
{ Args: { "p_correlation_id"?: string,"p_decision": string,"p_expected_version": number,"p_note"?: string,"p_quote_id": string }; Returns: Json
                           },
"decide_consent_request":
{ Args: { "p_correlation_id"?: string,"p_decision": string,"p_expected_version": number,"p_message"?: string,"p_note"?: string,"p_request_id": string }; Returns: Json
                           },
"decide_outbound_action":
{ Args: { "p_action_id": string,"p_correlation_id"?: string,"p_decision": string,"p_expected_version": number,"p_note"?: string,"p_payload_sha256"?: string }; Returns: {
              "created_at": string,
"decided_at": string | null,
"decided_by": string | null,
"decision_note": string | null,
"delivery_evidence": Json | null,
"execution_key": string,
"execution_started_at": string | null,
"expires_at": string,
"failure_code": string | null,
"id": string,
"kind": string,
"outcome_at": string | null,
"payload": NonNullable<Json>,
"payload_sha256": string,
"property_id": string,
"proposed_at": string,
"proposed_by": string | null,
"proposed_by_kind": string,
"provider": string | null,
"provider_ref": string | null,
"status": string,
"subject_id": string,
"subject_kind": string,
"summary": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "outbound_actions"
        isOneToOne: true
        isSetofReturn: false
      } },
"discard_lease_intake":
{ Args: { "p_correlation_id"?: string,"p_expected_version": number,"p_intake_id": string }; Returns: {
              "amends_tenancy_id": string | null,
"created_at": string,
"created_by": string | null,
"creates_property": boolean,
"document_id": string | null,
"id": string,
"lease_version_id": string | null,
"property_id": string,
"status": string,
"tenancy_id": string | null,
"updated_at": string,
"updated_by": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "lease_intakes"
        isOneToOne: true
        isSetofReturn: false
      } },
"end_space_right":
{ Args: { "p_correlation_id"?: string,"p_effective_to"?: string,"p_expected_version": number,"p_right_id": string }; Returns: {
              "created_at": string,
"created_by": string | null,
"effective_from": string,
"effective_to": string | null,
"id": string,
"kind": string,
"note": string | null,
"property_id": string,
"space_id": string,
"status": string,
"tenancy_id": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "tenancy_space_rights"
        isOneToOne: true
        isSetofReturn: false
      } },
"end_tenancy":
{ Args: { "p_correlation_id"?: string,"p_ended_on": string,"p_expected_version": number,"p_reason": string,"p_tenancy_id": string }; Returns: {
              "activated_at": string | null,
"activated_by": string | null,
"created_at": string,
"created_by": string | null,
"end_on": string | null,
"end_reason": string | null,
"ended_on": string | null,
"id": string,
"label": string,
"property_id": string,
"scope": string,
"start_on": string | null,
"status": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "tenancies"
        isOneToOne: true
        isSetofReturn: false
      } },
"enter_lease_term":
{ Args: { "p_correlation_id"?: string,"p_field_key": string,"p_lease_version_id": string,"p_reason": string,"p_value": Json }; Returns: Json
                           },
"finalize_lease_document":
{ Args: { "p_correlation_id"?: string,"p_document_id": string,"p_intake_id"?: string,"p_tenancy_label"?: string,"p_title"?: string }; Returns: Json
                           },
"import_payments":
{ Args: { "p_correlation_id"?: string,"p_file_name": string,"p_file_sha256": string,"p_row_count": number,"p_rows": Json,"p_tenancy_id": string }; Returns: Json
                           },
"lease_activation_check":
{ Args: { "p_lease_version_id": string }; Returns: Json
                           },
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
"link_request_to_case":
{ Args: { "p_case_id": string,"p_correlation_id"?: string,"p_maintenance_request_id": string }; Returns: {
              "case_id": string,
"created_at": string,
"created_by": string | null,
"id": string,
"maintenance_request_id": string | null,
"property_id": string,
"received_at": string,
"summary": string,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "case_reports"
        isOneToOne: true
        isSetofReturn: false
      } },
"open_maintenance_case":
{ Args: { "p_category"?: string,"p_correlation_id"?: string,"p_maintenance_request_id"?: string,"p_property_id": string,"p_space_ids"?: (string)[],"p_summary"?: string,"p_title"?: string,"p_urgency"?: string }; Returns: Json
                           },
"open_vacancy":
{ Args: { "p_available_from": string,"p_correlation_id"?: string,"p_label": string,"p_monthly_rent_minor": number,"p_property_id": string,"p_space_id": string,"p_token_hash": string }; Returns: Json
                           },
"platform_readiness":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"propose_contractor_contact":
{ Args: { "p_case_id": string,"p_contact_id": string,"p_correlation_id"?: string,"p_message": string,"p_method": string }; Returns: {
              "created_at": string,
"decided_at": string | null,
"decided_by": string | null,
"decision_note": string | null,
"delivery_evidence": Json | null,
"execution_key": string,
"execution_started_at": string | null,
"expires_at": string,
"failure_code": string | null,
"id": string,
"kind": string,
"outcome_at": string | null,
"payload": NonNullable<Json>,
"payload_sha256": string,
"property_id": string,
"proposed_at": string,
"proposed_by": string | null,
"proposed_by_kind": string,
"provider": string | null,
"provider_ref": string | null,
"status": string,
"subject_id": string,
"subject_kind": string,
"summary": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "outbound_actions"
        isOneToOne: true
        isSetofReturn: false
      } },
"publish_form_template":
{ Args: { "p_agreement": string,"p_correlation_id"?: string,"p_language": string,"p_property_id": string,"p_questions": Json,"p_request_type": string,"p_title": string }; Returns: Json
                           },
"publish_screening_criteria":
{ Args: { "p_correlation_id"?: string,"p_set_id": string }; Returns: Json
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
"record_bond":
{ Args: { "p_amount_minor": number,"p_correlation_id"?: string,"p_evidence_document_id"?: string,"p_expected_version"?: number,"p_lodged_on"?: string,"p_note"?: string,"p_reference"?: string,"p_status": string,"p_tenancy_id": string }; Returns: {
              "amount_minor": number,
"created_at": string,
"created_by": string | null,
"currency": string,
"evidence_document_id": string | null,
"id": string,
"lodged_on": string | null,
"note": string | null,
"property_id": string,
"reference": string | null,
"status": string,
"tenancy_id": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "tenancy_bonds"
        isOneToOne: true
        isSetofReturn: false
      } },
"record_case_quote":
{ Args: { "p_amount_minor": number,"p_case_id": string,"p_contractor_party_id": string,"p_correlation_id"?: string,"p_document_id"?: string,"p_received_on": string,"p_scope": string,"p_valid_until"?: string }; Returns: {
              "amount_minor": number,
"case_id": string,
"contractor_party_id": string,
"created_at": string,
"created_by": string | null,
"currency": string,
"decided_at": string | null,
"decided_by": string | null,
"decision_note": string | null,
"document_id": string | null,
"expense_id": string | null,
"id": string,
"property_id": string,
"received_on": string,
"scope": string,
"status": string,
"updated_at": string,
"updated_by": string | null,
"valid_until": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "case_quotes"
        isOneToOne: true
        isSetofReturn: false
      } },
"record_expense":
{ Args: { "p_amount_minor": number,"p_category": string,"p_correlation_id"?: string,"p_description": string,"p_idempotency_key"?: string,"p_incurred_on": string,"p_invoice_document_id"?: string,"p_paid_on"?: string,"p_payee": string,"p_property_id": string,"p_status": string,"p_tenancy_id"?: string }; Returns: {
              "amount_minor": number,
"category": string,
"created_at": string,
"created_by": string | null,
"currency": string,
"description": string,
"id": string,
"incurred_on": string,
"invoice_document_id": string | null,
"paid_on": string | null,
"payee": string,
"property_id": string,
"source_id": string | null,
"source_kind": string,
"status": string,
"tenancy_id": string | null,
"updated_at": string,
"updated_by": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "expenses"
        isOneToOne: true
        isSetofReturn: false
      } },
"record_payment":
{ Args: { "p_amount_minor": number,"p_correlation_id"?: string,"p_idempotency_key"?: string,"p_keep_if_similar"?: boolean,"p_received_on": string,"p_reference"?: string,"p_source_transaction_id"?: string,"p_tenancy_id": string }; Returns: Json
                           },
"record_screening_evaluation":
{ Args: { "p_application_id": string,"p_as_of": string,"p_correlation_id"?: string,"p_recommendation": string,"p_results": Json,"p_summary": string }; Returns: Json
                           },
"record_space_right":
{ Args: { "p_correlation_id"?: string,"p_effective_from"?: string,"p_kind": string,"p_note"?: string,"p_space_id": string,"p_tenancy_id": string }; Returns: {
              "created_at": string,
"created_by": string | null,
"effective_from": string,
"effective_to": string | null,
"id": string,
"kind": string,
"note": string | null,
"property_id": string,
"space_id": string,
"status": string,
"tenancy_id": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "tenancy_space_rights"
        isOneToOne: true
        isSetofReturn: false
      } },
"record_tenancy_notice":
{ Args: { "p_correlation_id"?: string,"p_document_id"?: string,"p_ends_on": string,"p_given_by": string,"p_given_on": string,"p_reason"?: string,"p_tenancy_id": string }; Returns: {
              "created_at": string,
"created_by": string | null,
"document_id": string | null,
"ends_on": string,
"given_by": string,
"given_on": string,
"id": string,
"property_id": string,
"reason": string | null,
"served_by": string | null,
"status": string,
"tenancy_id": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"withdrawn_on": string | null,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "tenancy_notices"
        isOneToOne: true
        isSetofReturn: false
      } },
"request_lease_extraction":
{ Args: { "p_correlation_id"?: string,"p_document_id": string }; Returns: {
              "attempts": number,
"created_at": string,
"document_id": string,
"error_code": string | null,
"extraction_kind": string,
"extractor_id": string | null,
"extractor_version": string | null,
"finished_at": string | null,
"id": string,
"lease_version_id": string | null,
"model": string | null,
"property_id": string,
"requested_at": string,
"requested_by": string | null,
"rule_set_id": string | null,
"started_at": string | null,
"status": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"warnings": NonNullable<Json>,
"worker": string | null,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "extraction_runs"
        isOneToOne: true
        isSetofReturn: false
      } },
"reserve_lease_document":
{ Args: { "p_byte_size": number,"p_correlation_id"?: string,"p_media_type": string,"p_original_name": string,"p_property_id": string,"p_sha256": string,"p_tenancy_label": string }; Returns: Json
                           },
"resolve_accommodation":
{ Args: { "p_application_id": string,"p_correlation_id"?: string }; Returns: Json
                           },
"resolve_review_flag":
{ Args: { "p_correlation_id"?: string,"p_expected_version": number,"p_flag_id": string }; Returns: Json
                           },
"reverse_payment":
{ Args: { "p_correlation_id"?: string,"p_expected_version": number,"p_payment_id": string,"p_reason": string }; Returns: {
              "amount_minor": number,
"created_at": string,
"created_by": string | null,
"currency": string,
"id": string,
"import_batch_id": string | null,
"kept_despite_similarity": boolean,
"property_id": string,
"received_on": string,
"reference": string | null,
"reversal_reason": string | null,
"reversed_at": string | null,
"reversed_by": string | null,
"similarity_key": string,
"source": string,
"source_row_number": number | null,
"source_transaction_id": string | null,
"status": string,
"tenancy_id": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "payments_received"
        isOneToOne: true
        isSetofReturn: false
      } },
"review_fact_proposal":
{ Args: { "p_correlation_id"?: string,"p_decision": string,"p_expected_version": number,"p_proposal_id": string,"p_reason"?: string,"p_value"?: Json }; Returns: Json
                           },
"review_lease_rules":
{ Args: { "p_correlation_id"?: string,"p_rule_keys": (string)[],"p_rule_set_id": string,"p_status": string }; Returns: number
                           },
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
"save_maintenance_contacts":
{ Args: { "p_contacts": Json,"p_correlation_id"?: string,"p_workspace_id": string }; Returns: Json
                           },
"save_screening_criteria":
{ Args: { "p_correlation_id"?: string,"p_criteria": Json,"p_property_id": string }; Returns: Json
                           },
"set_application_fact":
{ Args: { "p_application_id": string,"p_confirm": boolean,"p_correlation_id"?: string,"p_name": string,"p_note"?: string,"p_value": Json }; Returns: Json
                           },
"set_case_responsibility":
{ Args: { "p_case_id": string,"p_correlation_id"?: string,"p_expected_version": number,"p_note"?: string,"p_party"?: string,"p_status": string }; Returns: {
              "category": string,
"completed_on": string | null,
"created_at": string,
"created_by": string | null,
"id": string,
"location_certainty": string,
"property_id": string,
"repair_status": string,
"responsibility_note": string | null,
"responsibility_party": string | null,
"responsibility_status": string,
"space_ids": (string)[],
"title": string,
"updated_at": string,
"updated_by": string | null,
"urgency": string,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "maintenance_cases"
        isOneToOne: true
        isSetofReturn: false
      } },
"set_dispatch_mandate":
{ Args: { "p_correlation_id"?: string,"p_property_id": string,"p_urgencies": (string)[] }; Returns: Json
                           },
"set_notice_served_by":
{ Args: { "p_correlation_id"?: string,"p_notice_id": string,"p_served_by": string }; Returns: Json
                           },
"set_property_locale":
{ Args: { "p_correlation_id"?: string,"p_expected_version": number,"p_locale": string,"p_property_id": string }; Returns: {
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
"locale": string | null,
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
"set_request_urgency":
{ Args: { "p_correlation_id"?: string,"p_request_id": string,"p_urgency": string }; Returns: Json
                           },
"start_lease_intake":
{ Args: { "p_amends_tenancy_id"?: string,"p_correlation_id"?: string,"p_currency"?: string,"p_idempotency_key"?: string,"p_jurisdiction_code"?: string,"p_label"?: string,"p_property_id"?: string,"p_timezone"?: string,"p_workspace_id": string }; Returns: {
              "amends_tenancy_id": string | null,
"created_at": string,
"created_by": string | null,
"creates_property": boolean,
"document_id": string | null,
"id": string,
"lease_version_id": string | null,
"property_id": string,
"status": string,
"tenancy_id": string | null,
"updated_at": string,
"updated_by": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "lease_intakes"
        isOneToOne: true
        isSetofReturn: false
      } },
"start_owner_phone_enrolment":
{ Args: { "p_correlation_id"?: string,"p_phone": string,"p_workspace_id": string }; Returns: Json
                           },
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
"update_complaint":
{ Args: { "p_complaint_id": string,"p_correlation_id"?: string,"p_note"?: string,"p_status": string }; Returns: Json
                           },
"update_expense":
{ Args: { "p_correlation_id"?: string,"p_expected_version": number,"p_expense_id": string,"p_invoice_document_id"?: string,"p_paid_on"?: string,"p_status"?: string }; Returns: {
              "amount_minor": number,
"category": string,
"created_at": string,
"created_by": string | null,
"currency": string,
"description": string,
"id": string,
"incurred_on": string,
"invoice_document_id": string | null,
"paid_on": string | null,
"payee": string,
"property_id": string,
"source_id": string | null,
"source_kind": string,
"status": string,
"tenancy_id": string | null,
"updated_at": string,
"updated_by": string | null,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "expenses"
        isOneToOne: true
        isSetofReturn: false
      } },
"update_maintenance_case":
{ Args: { "p_case_id": string,"p_completed_on"?: string,"p_correlation_id"?: string,"p_expected_version": number,"p_repair_status"?: string,"p_space_ids"?: (string)[],"p_title"?: string,"p_urgency"?: string }; Returns: {
              "category": string,
"completed_on": string | null,
"created_at": string,
"created_by": string | null,
"id": string,
"location_certainty": string,
"property_id": string,
"repair_status": string,
"responsibility_note": string | null,
"responsibility_party": string | null,
"responsibility_status": string,
"space_ids": (string)[],
"title": string,
"updated_at": string,
"updated_by": string | null,
"urgency": string,
"version": number,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "maintenance_cases"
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
"locale": string | null,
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
      } },
"withdraw_tenancy_notice":
{ Args: { "p_correlation_id"?: string,"p_expected_version": number,"p_notice_id": string,"p_withdrawn_on"?: string }; Returns: {
              "created_at": string,
"created_by": string | null,
"document_id": string | null,
"ends_on": string,
"given_by": string,
"given_on": string,
"id": string,
"property_id": string,
"reason": string | null,
"served_by": string | null,
"status": string,
"tenancy_id": string,
"updated_at": string,
"updated_by": string | null,
"version": number,
"withdrawn_on": string | null,
"workspace_id": string
            }
                          SetofOptions: {
        from: "*"
        to: "tenancy_notices"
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
