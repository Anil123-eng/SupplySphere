export type Role =
  | 'SUPER_ADMIN'
  | 'PROCUREMENT_OFFICER'
  | 'SUPPLIER'
  | 'WAREHOUSE_OPERATOR'
  | 'PRODUCTION_PLANNER'
  | 'QUALITY_INSPECTOR'
  | 'FINANCE_OFFICER';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  plantId: string | null;
  supplierId: string | null;
  department: string | null;
  warehouseIds: string[];
  permissions: string[];
  plant?: { id: string; code: string; name: string } | null;
  supplier?: { id: string; code: string; name: string } | null;
}

export interface ApiEnvelope<T> {
  data: T;
  meta?: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface Plant {
  id: string;
  code: string;
  name: string;
}

export interface Warehouse {
  id: string;
  plantId: string;
  code: string;
  name: string;
  type: string;
  plant?: Plant;
  bins?: Bin[];
  balances?: InventoryBalance[];
  _count?: { balances?: number };
}

export interface Bin {
  id: string;
  warehouseId: string;
  code: string;
  zone?: string | null;
}

export interface Supplier {
  id: string;
  code: string;
  name: string;
  contactEmail: string;
  contactPhone?: string | null;
  status: string;
  leadTimeDays: number;
  performanceScore?: string | null;
  onTimeDeliveryRate?: string | null;
  qualityAcceptanceRate?: string | null;
  _count?: { purchaseOrders?: number };
}

export interface Item {
  id: string;
  sku: string;
  name: string;
  description?: string | null;
  type: 'RAW_MATERIAL' | 'COMPONENT' | 'FINISHED_GOOD' | 'PACKAGING';
  baseUom: string;
  standardCost: string;
  reorderPoint: string;
  safetyStock: string;
  leadTimeDays: number;
  requiresInspection: boolean;
  isActive: boolean;
  boms?: Bom[];
}

export interface BomLine {
  id: string;
  componentItemId: string;
  quantity: string;
  uom: string;
  scrapPercent: string;
  component?: Item;
}

export interface Bom {
  id: string;
  itemId: string;
  version: number;
  status: 'DRAFT' | 'APPROVED' | 'RETIRED';
  outputQty: string;
  outputUom: string;
  item?: Item;
  lines: BomLine[];
  effectiveFrom?: string | null;
}

export interface PurchaseOrderLine {
  id: string;
  itemId: string;
  quantity: string;
  receivedQty: string;
  uom: string;
  unitCost: string;
  lineTotal: string;
  item?: Item;
}

export interface PurchaseOrder {
  id: string;
  number: string;
  supplierId: string;
  plantId: string;
  warehouseId: string;
  status: string;
  currency: string;
  subtotal: string;
  expectedDate?: string | null;
  notes?: string | null;
  approvedAt?: string | null;
  supplier?: Supplier;
  plant?: Plant;
  warehouse?: Warehouse;
  lines?: PurchaseOrderLine[];
  receipts?: GoodsReceipt[];
  _count?: { lines: number; receipts: number };
}

export interface Batch {
  id: string;
  batchNumber: string;
  itemId: string;
  status: 'QUARANTINE' | 'AVAILABLE' | 'HOLD' | 'CONSUMED' | 'REJECTED';
  receivedAt: string;
  expiryAt?: string | null;
  item?: Item;
}

export interface InventoryBalance {
  id: string;
  itemId: string;
  warehouseId: string;
  binId: string;
  batchId: string;
  onHandQuantity: string;
  reservedQuantity: string;
  version: number;
  item?: Item;
  warehouse?: Warehouse;
  bin?: Bin;
  batch?: Batch;
  updatedAt: string;
}

export interface GoodsReceiptLine {
  id: string;
  itemId: string;
  quantity: string;
  acceptedQty: string;
  rejectedQty: string;
  uom: string;
  lotNumber?: string | null;
  batch?: Batch | null;
  item?: Item;
}

export interface GoodsReceipt {
  id: string;
  receiptNumber: string;
  status: string;
  receivedAt: string;
  purchaseOrder?: PurchaseOrder;
  warehouse?: Warehouse;
  bin?: Bin;
  lines: GoodsReceiptLine[];
}

export interface ReservationAllocation {
  id: string;
  batchId: string;
  quantity: string;
  batch?: Batch;
}

export interface MaterialReservation {
  id: string;
  itemId: string;
  requiredQty: string;
  reservedQty: string;
  status: string;
  item?: Item;
  allocations?: ReservationAllocation[];
}

export interface ProductionBatch {
  id: string;
  batchNumber: string;
  quantityProduced: string;
  quantityRejected: string;
  status: string;
  batch?: Batch;
  inspections?: QualityInspection[];
}

export interface WorkOrder {
  id: string;
  number: string;
  itemId: string;
  bomVersionId: string;
  plantId: string;
  warehouseId: string;
  outputBinId?: string | null;
  status: string;
  quantityPlanned: string;
  quantityProduced: string;
  quantityRejected: string;
  priority: number;
  dueDate?: string | null;
  plannedStart?: string | null;
  createdBy?: string;
  createdAt: string;
  item?: Item;
  bom?: Bom;
  warehouse?: Warehouse;
  plant?: Plant;
  reservations?: MaterialReservation[];
  productionBatches?: ProductionBatch[];
  _count?: { reservations?: number; productionBatches?: number };
}

export interface QualityResult {
  id: string;
  parameter: string;
  expectedValue: string;
  actualValue: string;
  passed: boolean;
}

export interface QualityInspection {
  id: string;
  inspectionNumber: string;
  type: 'INCOMING' | 'IN_PROCESS' | 'FINAL';
  status: 'PENDING' | 'PASSED' | 'FAILED' | 'ON_HOLD';
  itemId: string;
  sampledQty: string;
  rejectedQty: string;
  notes?: string | null;
  completedAt?: string | null;
  item?: Item;
  batch?: Batch;
  workOrder?: WorkOrder;
  productionBatch?: ProductionBatch;
  results?: QualityResult[];
}

export interface DispatchLine {
  id: string;
  itemId: string;
  batchId: string;
  quantity: string;
  uom: string;
  item?: Item;
  batch?: Batch;
}

export interface Dispatch {
  id: string;
  dispatchNumber: string;
  plantId: string;
  warehouseId: string;
  workOrderId?: string | null;
  status: 'DRAFT' | 'PICKED' | 'READY' | 'DISPATCHED' | 'CANCELLED';
  carrier?: string | null;
  trackingNumber?: string | null;
  dispatchedAt?: string | null;
  warehouse?: Warehouse;
  plant?: Plant;
  workOrder?: WorkOrder;
  lines?: DispatchLine[];
}

export interface ExecutiveDashboard {
  kpis: {
    activeSuppliers: number;
    openPurchaseOrders: number;
    pendingApprovals: number;
    inventoryValue: string;
    lowStockItems: number;
    dispatchesLast30Days: number;
    qualityPassRate: number | null;
  };
  workOrders: Record<string, number>;
  qualityByStatus: Record<string, number>;
  recentActivity: Array<{
    id: string;
    action: string;
    entityType: string;
    createdAt: string;
  }>;
}

export interface IntegrationJob {
  id: string;
  queue: string;
  name: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  result?: unknown;
  error?: string | null;
  createdAt: string;
}

export interface LowStockItem {
  id: string;
  sku: string;
  name: string;
  baseUom: string;
  onHand: string;
  reorderPoint: string;
  safetyStock: string;
  shortage: string;
}
