import { notFound } from "next/navigation";
import { getAuthContext } from "@/lib/auth/session";
import { JudgementWorkspace } from "@/components/judgement-workspace";
export const dynamic = "force-dynamic";

// SYNTHETIC rows for layout, speed and responsive tests. Dev-only, never an authentication bypass.
const types = ["Error Type 3 · Lead in steel", "Error Type 7 · Mass tolerance", "Error Type 12 · PFOA", "Error Type 19 · Numerical"];
const rows = Array.from({ length: 600 }, (_, i) => ({
  id: `00000000-0000-4000-9000-${String(i + 1).padStart(12, "0")}`, source_record_key: "FX-" + (1000 + i), error_type_label: types[i % 4],
  delivery_part_no: `FX${82110 + i}-KK0${i % 9}`, supplier_code: String(9000 + (i % 37)), source_status: i % 5 === 0 ? "COMPLETE" : "WORKING", source_year: "2026",
  source_month: String(1 + (i % 11)), judge: i % 3 === 0 ? (i % 2 ? "OK" : "NG") : null, km_judge: i % 9 === 0 ? "OK" : null, source_km_judge_label: null,
  assigned_person: null, starting_date: null, judgement_procedure: null, ok_comment: null, imds_reject_comment: null, case_id: null,
  cas: i % 4 === 0 ? "7439-92-1" : "", substance_name: i % 4 === 0 ? "Lead" : "", comment_last_time: "",
}));

export default async function JudgementFixture() {
  if (process.env.NODE_ENV !== "development" || process.env.TRACKER_TEST_FIXTURE !== "1") notFound();
  const auth = await getAuthContext(); if (auth.configured) notFound();
  return <JudgementWorkspace rows={rows as never} year={2026} role="admin" actorName="Fixture" sourceDate="2026-11-29T00:00:00Z" queryError={null}/>;
}
