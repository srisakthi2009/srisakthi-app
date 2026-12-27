// Synthetic fixture only. No real business or Firebase data.
const masters=[
 {partId:'P_0001',sku:'0001',name:'Demo drain pump',brand:'Haier',category:'Washing Machine',active:true,minStock:2,reorderLevel:4},
 {partId:'P_0002',sku:'0002',name:'Demo filter',brand:'Haier',category:'Refrigerator',active:true,minStock:1,reorderLevel:3},
 {partId:'P_0003',sku:'0003',name:'Demo remote',brand:'Demo Brand',category:'TV',active:true,minStock:1,reorderLevel:2},
 {partId:'P_0004',sku:'0004',name:'Demo cover',brand:'Demo Brand',category:'Small Appliances',active:true,minStock:1,reorderLevel:2},
 {partId:'P_0005',sku:'0005',name:'Demo relay',brand:'Haier',category:'Freezer',active:true,minStock:1,reorderLevel:2}
];
const batches=[
 {batchId:'B1',sku:'0001',partId:'P_0001',quantity:6,inwardDate:'2026-11-12',sequence:1,fixedRatePaise:24000,receiptId:'R1'},
 {batchId:'B2',sku:'0001',partId:'P_0001',quantity:2,inwardDate:'2026-12-20',sequence:2,fixedRatePaise:26000,receiptId:'R2'},
 {batchId:'B3',sku:'0002',partId:'P_0002',quantity:1,inwardDate:'2026-10-01',sequence:1,fixedRatePaise:15000,receiptId:'R1'},
 {batchId:'B4',sku:'0003',partId:'P_0003',quantity:0,inwardDate:'2026-09-01',sequence:1,fixedRatePaise:10000,receiptId:'R1'},
 {batchId:'B5',sku:'0004',partId:'P_0004',quantity:3,inwardDate:null,sequence:1,fixedRatePaise:null,sourceReference:'Demo opening'}
];
const balances=[['0001',8],['0002',1],['0003',0],['0004',3]].map(([sku,quantity])=>({partId:'P_'+sku,sku,quantity,reconciled:true}));
const technicianOutstanding=[{lineId:'TL1',slipId:'DEMO-SLIP-1',technicianId:'DEMO-TECH-1',sku:'0003',partId:'P_0003',quantity:2,issueDate:'2026-10-01',
 allocations:[{batchId:'B4',sku:'0003',quantity:2,inwardDate:'2026-09-01',sequence:1,fixedRatePaise:10000,issueDate:'2026-10-01'}]}];
const defectiveClaims=[
 {claimId:'D1',oldSku:'0002',partId:'P_0002',quantity:2,arrivalDate:'2026-11-12',fixedRatePaise:15000,status:'Pending Packing',physicalLocation:'store',expectedClaimPaise:24000,receivedCreditPaise:null,outcome:null,technicianId:'DEMO-TECH-1',reference:'DEMO-CN-1'},
 {claimId:'D2',oldSku:'0001',partId:'P_0001',quantity:1,arrivalDate:'2026-10-01',fixedRatePaise:24000,status:'Credit Note Pending',physicalLocation:'company',expectedClaimPaise:null,receivedCreditPaise:null,outcome:'approved',technicianId:'DEMO-TECH-1',reference:'DEMO-CN-2'},
 {claimId:'D3',oldSku:'0003',partId:'P_0003',quantity:1,arrivalDate:'2026-12-01',fixedRatePaise:10000,status:'Closed',physicalLocation:'company retained',expectedClaimPaise:9000,receivedCreditPaise:8000,outcome:'approved',technicianId:'DEMO-TECH-1',reference:'DEMO-CN-3'}
];
export const DEMO_SNAPSHOT={complete:true,asOf:'2026-12-27',masters,balances,batches,technicianOutstanding,defectiveClaims,
 receipts:[{receiptId:'R1',invoiceNo:'DEMO-INV-1'},{receiptId:'R2',invoiceNo:'DEMO-INV-2'}]};
