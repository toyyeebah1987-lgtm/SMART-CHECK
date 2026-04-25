export type Shift = 'เช้า' | 'บ่าย' | 'ดึก';
export type Role = 'admin' | 'user' | 'viewer';
export type CheckFrequency = 'Daily' | 'SetSterile' | 'Monthly';

export interface User {
  uid: string;
  email: string;
  name: string;
  role: Role;
  createdAt: string;
}

export interface TelegramConfig {
  botToken: string;
  chatId: string;
  enabled: boolean;
  lastNotificationSentDate?: string;
}

export interface AppConfig {
  categories: string[];
}

export interface ItemExpiry {
  id: string;
  date: string; // YYYY-MM-DD
  quantity: number;
}

export interface Item {
  id: string;
  name: string;
  category: string;
  quantity: number;
  minQuantity?: number; // จุดสั่งซื้อ (Reorder Point)
  barcode?: string; // รหัสบาร์โค้ด
  unit: string;
  unitPrice?: number; // ราคาต่อหน่วย
  expiryDate: string | null; // YYYY-MM-DD format (for normal items)
  expiryDates?: ItemExpiry[]; // Multiple expiry dates for SetSterile
  location: string;
  notes: string;
  lastChecked: string | null; // ISO string
  lastCheckedShift?: Shift | null;
  checkFrequency: CheckFrequency;
}

export interface CheckHistory {
  id: string;
  itemId: string;
  date: string; // ISO string
  shift: Shift;
  previousQuantity: number;
  newQuantity: number;
  checkedBy: string;
  checkedByName: string;
  notes: string;
}
