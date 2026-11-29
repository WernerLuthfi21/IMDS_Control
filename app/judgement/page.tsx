import { redirect } from "next/navigation";
import { uniqueById } from "@/lib/judgement/ids";
import { pick } from "@/lib/judgement/gcats-detail";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/auth/session";
import { JudgementWorkspace } from "@/components/judgement-workspace";
import { extractRowFacts } from "@/lib/judgement/row-facts";

export const dynamic = "force-dynamic";

export default async function JudgementPage({ searchParams }: { searchParams: Promise<{ q?: string; autojudge?: string }> }) {
  const params = await searchParams;
  const initialSearch = String(params.q || "").slice(0, 80);
  const openAutoJudgeSettings = params.autojudge === "settings";
  const auth = await getAuthContext();
  if (!auth.configured) redirect("/setup-required");
  if (!auth.userId) redirect("/login?next=%2Fjudgement");
  const role = auth.role || "viewer";
  if (role === "supplier") redirect("/supplier-precheck");
  if (!["admin", "preparer", "reviewer", "viewer", "rule_author", "rule_approver"].includes(role)) redirect("/workspace");
  const supabase = (await createClient())!;
  const year = new Date().getFullYear();

  // gcat_error_items is readable by all internal roles. import_batches metadata is
  // intentionally restricted by RLS, so derive the latest committed snapshot from
  // the most recently refreshed source record rather than widening batch permissions.
  const { data: latestSource, error: latestError } = await supabase.from("gcat_error_items")
    .select("source_batch_id,source_last_seen_at")
    .not("source_batch_id", "is", null)
    .order("source_last_seen_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  let rows: Array<Record<string, unknown>> = [];
  let queryError: string | null = latestError?.message || null;
  if (latestSource?.source_batch_id) {
    // Read every row in bounded pages, never hiding cases after a fixed window. Count first, then fetch the pages
    // four at a time (they were read one after another, which made the page slow on large snapshots).
    const pageSize = 1000;
    const base = () => supabase.from("gcat_error_items").select("id,source_record_key,error_type_label,delivery_part_no,supplier_code,source_status,source_year,source_month,judge,km_judge,source_judge_label,source_km_judge_label,assigned_person,starting_date,judgement_procedure,ok_comment,imds_reject_comment,last_change_date,case_id,raw_source")
      .eq("source_batch_id", latestSource.source_batch_id)
      .eq("source_year", String(year));
    const { count, error: countError } = await supabase.from("gcat_error_items").select("id", { count: "exact", head: true })
      .eq("source_batch_id", latestSource.source_batch_id).eq("source_year", String(year));
    if (countError) queryError = countError.message;
    const pages = Math.max(1, Math.ceil((count || 0) / pageSize));
    const results: Array<Array<Record<string, unknown>>> = new Array(pages);
    for (let start = 0; start < pages && !queryError; start += 4) {
      const batch = await Promise.all(Array.from({ length: Math.min(4, pages - start) }, (_, k) => {
        const from = (start + k) * pageSize;
        return base().order("source_month", { ascending: false }).order("last_change_date", { ascending: false, nullsFirst: true })
          // Unique tiebreaker: without it offset pages can repeat or skip rows with equal sort keys.
          .order("id", { ascending: true }).range(from, from + pageSize - 1);
      }));
      batch.forEach((r, k) => { if (r.error) queryError = r.error.message; else results[start + k] = (r.data || []) as Array<Record<string, unknown>>; });
    }
    rows = results.flat().filter(Boolean);
    // A snapshot that grew between the count and the reads: fetch the remainder.
    for (let from = pages * pageSize; !queryError && rows.length >= pages * pageSize; from += pageSize) {
      const r = await base().order("source_month", { ascending: false }).order("last_change_date", { ascending: false, nullsFirst: true }).order("id", { ascending: true }).range(from, from + pageSize - 1);
      if (r.error) { queryError = r.error.message; break; }
      rows.push(...((r.data || []) as Array<Record<string, unknown>>));
      if ((r.data || []).length < pageSize) break;
    }
    rows = uniqueById(rows).map(({ raw_source, ...rest }) => {
      // Only display fields go to the browser; source evidence stays on the server.
      const f = extractRowFacts(raw_source as Record<string, unknown> | null);
      return { ...rest, cas: f.cas, substance_name: f.substanceName, comment_last_time: pick(raw_source as Record<string, unknown> | null, "Comment(last time)", "Comment (last time)") };
    });
  }

  return <JudgementWorkspace
    rows={rows as never}
    year={year}
    role={role}
    actorName={auth.displayName || auth.email || "You"}
    sourceDate={latestSource?.source_last_seen_at || null}
    queryError={queryError}
    initialSearch={initialSearch}
    openAutoJudgeSettings={openAutoJudgeSettings}
  />;
}
