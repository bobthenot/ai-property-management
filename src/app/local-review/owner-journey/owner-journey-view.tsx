"use client";

import { useMemo, useState } from "react";

import type { modelGateway } from "@/intelligence";
import type { RentPayment } from "@/modules/money";
import { tenancy } from "@/modules/records";
import {
  JOURNEY_CONTEXT,
  JOURNEY_TODAY,
  establishFromTerms,
  importJourneyLedger,
  journeyActions,
  journeySchedule,
  reconcile,
  simulatedMaintenance,
  syntheticBankCsv,
} from "@/preview/owner-journey";
import { LedgerImportPreview, RentBalancePanel } from "@/ui/finance/finance-panels";
import { InboxList, MaintenanceCaseCard, RequiredActionsList } from "@/ui/operations/operations-panels";
import { Badge, Card } from "@/ui/primitives";
import { describeRent, describeState } from "@/ui/tenancy/format";
import { OnboardingPlanList, OnboardingReviewPanel } from "@/ui/tenancy/onboarding-review";

const STEPS = ["Upload agreement", "Confirm terms", "Establish tenancy", "Rent schedule", "Reconcile a payment", "Maintenance request", "Required actions"] as const;

function StepCard({ n, current, children, title }: { n: number; current: number; title: string; children: React.ReactNode }) {
  if (current < n) return null;
  return (
    <Card title={`${n + 1}. ${title}`} id={`step-${n + 1}`} actions={<Badge tone="warning">Synthetic · not saved</Badge>}>
      {children}
    </Card>
  );
}

export function OwnerJourney({ leaseText, extracted, provenance }: { leaseText: string; extracted: tenancy.ExtractedTermLike[]; provenance: modelGateway.Provenance }) {
  const [step, setStep] = useState(0);
  const [uploaded, setUploaded] = useState(false);
  const [terms, setTerms] = useState<tenancy.TenancyTerms | null>(null);
  const [csv, setCsv] = useState<string>("");
  const [previewed, setPreviewed] = useState(false);
  const [payments, setPayments] = useState<RentPayment[]>([]);
  const [maintenance, setMaintenance] = useState<ReturnType<typeof simulatedMaintenance> | null>(null);

  const initialReview = useMemo(() => tenancy.buildReview({ documentId: JOURNEY_CONTEXT.sourceDocumentId, extractedAt: `${JOURNEY_TODAY}T08:00:00Z`, terms: extracted }), [extracted]);
  const established = useMemo(() => (terms ? establishFromTerms(terms) : null), [terms]);
  const charges = useMemo(() => (established ? journeySchedule(established.tenancy) : []), [established]);
  const importResult = useMemo(() => (previewed ? importJourneyLedger(csv) : null), [csv, previewed]);
  const balance = useMemo(() => (established ? reconcile(charges, payments) : null), [established, charges, payments]);
  const actions = useMemo(
    () => (established && balance && maintenance ? journeyActions({ tenancy: established.tenancy, balance, maintenance: maintenance.case, inbox: [maintenance.message] }) : []),
    [established, balance, maintenance],
  );
  const next = (n: number) => setStep((s) => Math.max(s, n));

  return (
    <div className="stack">
      <nav aria-label="Journey steps">
        <ol className="row journey-steps">
          {STEPS.map((label, i) => (
            <li key={label}>
              <Badge tone={i < step ? "success" : i === step ? "accent" : "neutral"}>
                {i + 1}. {label}
              </Badge>
            </li>
          ))}
        </ol>
      </nav>

      <StepCard n={0} current={step} title="Upload the tenancy agreement">
        {!uploaded ? (
          <>
            <p>Choose the agreement. In this review the only file is a synthetic NSW-style residential tenancy agreement with fictional parties.</p>
            <button type="button" className="btn btn-primary" onClick={() => setUploaded(true)}>
              Use the synthetic NSW agreement
            </button>
          </>
        ) : (
          <>
            <details>
              <summary>Agreement text (synthetic)</summary>
              <pre className="pre-wrap">{leaseText}</pre>
            </details>
            <p>
              <Badge tone="info">Proposal, not a record</Badge> {extracted.filter((t) => t.status === "found").length} terms found, {extracted.filter((t) => t.status !== "found").length} not stated or unclear. Gateway:{" "}
              <code>{provenance.operation}</code> · prompt <code>{provenance.promptVersion}</code> · provider <code>{provenance.provider}</code> · evidence problems {provenance.evidenceProblems.length}.
            </p>
            {step === 0 && (
              <button type="button" className="btn btn-primary" onClick={() => next(1)}>
                Review what was found
              </button>
            )}
          </>
        )}
      </StepCard>

      <StepCard n={1} current={step} title="Confirm the extracted terms">
        {terms ? (
          <p>
            <Badge tone="success">Terms confirmed by you</Badge> {describeRent(terms.rent.value)} · from {terms.startOn.value}
            {terms.endOn ? ` to ${terms.endOn.value}` : ""}.
          </p>
        ) : (
          <OnboardingReviewPanel
            initial={initialReview}
            onComplete={(t) => {
              setTerms(t);
              next(2);
            }}
          />
        )}
      </StepCard>

      {established && (
        <StepCard n={2} current={step} title="Establish the tenancy">
          <p>
            <strong>{established.tenancy.label}</strong> · {describeState(tenancy.tenancyStateAt(established.tenancy, JOURNEY_TODAY))} · {describeRent(tenancy.currentTerms(established.tenancy, JOURNEY_TODAY)!.rent.value)}
          </p>
          <p className="muted">These are the commands the real flow will run. Steps marked for consolidation need the tenancy tables; nothing was written here.</p>
          <OnboardingPlanList plan={established.plan} />
          {step === 2 && (
            <button type="button" className="btn btn-primary" onClick={() => next(3)}>
              Generate the rent schedule
            </button>
          )}
        </StepCard>
      )}

      {established && balance && (
        <StepCard n={3} current={step} title="Rent schedule">
          <p>
            {charges.length} rent periods are due by {JOURNEY_TODAY}, from the confirmed terms only. {payments.length === 0 && "No payments are recorded yet, so nothing counts as paid."}
          </p>
          <RentBalancePanel balance={balance} />
          {step === 3 && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setCsv(syntheticBankCsv(charges));
                next(4);
              }}
            >
              Import a bank export
            </button>
          )}
        </StepCard>
      )}

      <StepCard n={4} current={step} title="Reconcile a payment">
        <label className="field">
          <span>Bank export (CSV, synthetic)</span>
          <textarea
            className="input"
            rows={6}
            value={csv}
            onChange={(e) => {
              setCsv(e.target.value);
              setPreviewed(false);
            }}
          />
        </label>
        {!previewed && (
          <button type="button" className="btn btn-secondary" onClick={() => setPreviewed(true)}>
            Preview import
          </button>
        )}
        {importResult && <LedgerImportPreview result={importResult} currency="AUD" />}
        {importResult && payments.length === 0 && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setPayments(importResult.payments);
              next(5);
            }}
          >
            Record {importResult.payments.length} payments
          </button>
        )}
        {payments.length > 0 && (
          <p>
            <Badge tone="success">Reconciled</Badge> Paid to {balance?.paidTo ?? "—"}. The rent schedule above now shows what was applied to each period.
          </p>
        )}
      </StepCard>

      <StepCard n={5} current={step} title="A maintenance request arrives">
        {!maintenance ? (
          <button type="button" className="btn btn-primary" onClick={() => setMaintenance(simulatedMaintenance())}>
            Simulate an incoming message
          </button>
        ) : (
          <>
            <InboxList items={[maintenance.message]} />
            <MaintenanceCaseCard c={maintenance.case} spaceLabels={{ kitchen: "Kitchen" }} tenancyLabels={{ [established?.tenancy.id ?? ""]: established?.tenancy.label ?? "" }} />
            {step === 5 && (
              <button type="button" className="btn btn-primary" onClick={() => next(6)}>
                See what needs me
              </button>
            )}
          </>
        )}
      </StepCard>

      <StepCard n={6} current={step} title="What needs you">
        <RequiredActionsList actions={actions} />
      </StepCard>
    </div>
  );
}
