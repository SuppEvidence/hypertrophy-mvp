import { decisionReasons, evidenceChoices, type FollowUp } from "@/lib/coaching/decision-follow-up";

export function DecisionFollowUpFields({ expected, evidence = [], days = 14 }: {
  expected?: string; evidence?: FollowUp["evidence"]; days?: number;
}) {
  const field = "mt-1 block w-full rounded border border-slate-700 bg-slate-950 p-2 text-slate-100";
  return <details className="mb-2 rounded-lg border border-slate-800 p-2 text-xs text-slate-300">
    <summary className="cursor-pointer">{expected ? "Reason & follow-up" : "Why keep the current approach?"}</summary>
    <div className="mt-2 grid gap-2">
      <label>Reason<select name="reason" className={field}><option value="">Optional</option>{decisionReasons.map(reason => <option key={reason}>{reason}</option>)}</select></label>
      <label>Notes<input name="note" maxLength={500} className={field} /></label>
      {expected && <>
        <label>Expected result and what would make you reconsider<textarea name="expected" defaultValue={expected} maxLength={700} rows={3} className={field} /></label>
        <label>Review in (days)<input name="days" type="number" min={1} max={90} defaultValue={days} className={field} /></label>
        <fieldset><legend>What to check</legend><div className="mt-1 flex flex-wrap gap-3">{evidenceChoices.map(choice => <label key={choice} className="flex items-center gap-1"><input type="checkbox" name="evidence" value={choice} defaultChecked={evidence.includes(choice)} />{choice}</label>)}</div></fieldset>
      </>}
    </div>
  </details>;
}
