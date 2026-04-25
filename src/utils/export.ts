import * as XLSX from 'xlsx';
import { Item, CheckHistory } from '../types';

export const exportInventoryToExcel = (items: Item[]) => {
  const data = items.map(item => ({
    'รหัส': item.id,
    'ชื่อรายการ': item.name,
    'หมวดหมู่': item.category,
    'จำนวน': item.quantity,
    'หน่วยนับ': item.unit,
    'ราคา/หน่วย': item.unitPrice || 0,
    'วันหมดอายุ': item.expiryDate || 'ไม่มี',
    'สถานที่จัดเก็บ': item.location,
    'ความถี่ในการตรวจสอบ': item.checkFrequency === 'Daily' ? 'วิสัญญี' : item.checkFrequency === 'SetSterile' ? 'Set sterile' : 'ทุกเดือน',
    'ตรวจสอบล่าสุด': item.lastChecked ? new Date(item.lastChecked).toLocaleString('th-TH') : 'ยังไม่เคยตรวจสอบ',
    'เวรที่ตรวจสอบล่าสุด': item.lastCheckedShift || 'ไม่มีข้อมูล',
    'หมายเหตุ': item.notes
  }));

  const worksheet = XLSX.utils.json_to_sheet(data);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Inventory');
  
  XLSX.writeFile(workbook, `THEPHA_SMART_CHECK_Inventory_${new Date().toISOString().split('T')[0]}.xlsx`);
};

export const exportHistoryToExcel = (history: CheckHistory[], items: Item[]) => {
  const data = history.map(h => {
    const item = items.find(i => i.id === h.itemId);
    return {
      'วัน-เวลา': new Date(h.date).toLocaleString('th-TH'),
      'เวร': h.shift,
      'ชื่อรายการ': item ? item.name : 'รายการถูกลบไปแล้ว',
      'ประเภท': item ? (item.checkFrequency === 'Daily' ? 'วิสัญญี' : item.checkFrequency === 'SetSterile' ? 'Set sterile' : 'ประจำเดือน') : 'ไม่มีข้อมูล',
      'หมวดหมู่': item ? item.category : 'ไม่มีข้อมูล',
      'จำนวนเดิม': h.previousQuantity,
      'จำนวนใหม่': h.newQuantity,
      'ผู้ตรวจเช็ค': h.checkedByName,
      'หมายเหตุ': h.notes
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(data);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Check History');
  
  XLSX.writeFile(workbook, `THEPHA_SMART_CHECK_History_${new Date().toISOString().split('T')[0]}.xlsx`);
};
