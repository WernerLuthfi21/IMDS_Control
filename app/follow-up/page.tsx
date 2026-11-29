import { SupplierFollowup } from "@/components/supplier-followup";
import { CommNav } from "@/components/comm/comm-nav";
export default async function FollowUpPage({searchParams}:{searchParams:Promise<{itemId?:string;supplierCode?:string;partNo?:string;errorType?:string;channel?:string}>}){const initial=await searchParams;return <><CommNav current="followup" title="Supplier Follow-up" subtitle="Follow up IMDS suppliers: e-mail automation, Outlook drafts, manual WhatsApp and history." badge="IMDS SUPPLIERS"/><SupplierFollowup initial={initial}/></>}
