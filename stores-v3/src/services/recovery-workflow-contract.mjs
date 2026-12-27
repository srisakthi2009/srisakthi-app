// Shared browser-safe workflow constraints. Server retains authoritative validation.
export const DEFECTIVE_STATUSES=Object.freeze([
 'Defective Part Received','Pending Verification','Verified / Approved','SR Number Updated','DPR Created',
 'Pending Packing','Ready for Dispatch','Sent to Company','Company Received','Under Company Inspection',
 'Warranty Approved','Warranty Rejected','Credit Note Pending','Credit Note Received','Credit Note Verified',
 'Credit Note Adjusted','Closed'
]);
const transitions=new Map(DEFECTIVE_STATUSES.map((status,i)=>[status,
 i===9?[DEFECTIVE_STATUSES[10],DEFECTIVE_STATUSES[11]]:
 i===10?[DEFECTIVE_STATUSES[12]]:i===11?[DEFECTIVE_STATUSES[16]]:
 i===16?[]:[DEFECTIVE_STATUSES[i+1]]]));
export const nextClaimStatuses=status=>[...(transitions.get(status)??[])];
export const ADJUSTMENT_REASONS=Object.freeze(['Physical Stock Correction','Missing Stock','Damaged Store Stock','Wrong Entry Correction','Opening Stock Correction']);
export const ASSET_CATEGORIES=Object.freeze(['Uniform','Tool Kit / Tool Bag','Machine & Meter','Safety Gear','SIM / ID Card']);
