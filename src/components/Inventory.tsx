import React, { useState, useMemo } from 'react';
import { Item, CheckHistory, AppConfig, User, ItemExpiry } from '../types';
import { differenceInDays, parseISO, intervalToDuration, startOfDay } from 'date-fns';
import { Search, Plus, Edit2, CheckSquare, Download, Trash2, Clock, AlertTriangle, ArrowUpDown, ArrowUp, ArrowDown, FileUp, Info, PackageSearch, X } from 'lucide-react';
import * as XLSX from 'xlsx';
import { generateId } from '../utils/storage';
import { exportInventoryToExcel } from '../utils/export';
import { getCurrentShift } from '../utils/shift';
import { db, handleFirestoreError, OperationType } from '../utils/firebase';
import { ConfirmModal } from './ConfirmModal';

interface InventoryProps {
  items: Item[];
  setItems: (items: Item[]) => void;
  addHistory: (history: CheckHistory) => void;
  config: AppConfig;
  isAdmin: boolean;
  currentUser: User;
}

export const Inventory: React.FC<InventoryProps> = ({ items, setItems, addHistory, config, isAdmin, currentUser }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string | 'All'>('All');
  const [sortConfig, setSortConfig] = useState<{ key: keyof Item, direction: 'asc' | 'desc' } | null>(null);
  
  // Modal states
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isCheckModalOpen, setIsCheckModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<Item | null>(null);
  const [itemToDelete, setItemToDelete] = useState<string | null>(null);
  const [importSummary, setImportSummary] = useState<{ total: number, valid: Item[], updated: Item[], errors: string[] } | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  
  // Form states
  const [formData, setFormData] = useState<Partial<Item>>({
    name: '', category: config.categories[0] || '', quantity: 0, minQuantity: 0, barcode: '', unit: '', unitPrice: 0, expiryDate: '', expiryDates: [], location: '', notes: '', checkFrequency: 'Monthly'
  });
  
  // Check form state
  const [checkData, setCheckData] = useState({
    itemId: '', newQuantity: 0, notes: ''
  });

  const requestSort = (key: keyof Item) => {
    let direction: 'asc' | 'desc' = 'asc';
    if (sortConfig && sortConfig.key === key && sortConfig.direction === 'asc') {
      direction = 'desc';
    }
    setSortConfig({ key, direction });
  };

  const filteredItems = useMemo(() => {
    let result = items.filter(item => {
      const matchesSearch = item.name.toLowerCase().includes(searchTerm.toLowerCase()) || 
                            item.location.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesCategory = categoryFilter === 'All' || item.category === categoryFilter;
      return matchesSearch && matchesCategory;
    });

    if (sortConfig !== null) {
      result.sort((a, b) => {
        let aValue = a[sortConfig.key];
        let bValue = b[sortConfig.key];
        
        if (aValue === undefined || aValue === null) aValue = '';
        if (bValue === undefined || bValue === null) bValue = '';

        if (typeof aValue === 'string' && typeof bValue === 'string') {
          return sortConfig.direction === 'asc' 
            ? aValue.localeCompare(bValue, 'th') 
            : bValue.localeCompare(aValue, 'th');
        }

        if (aValue < bValue) {
          return sortConfig.direction === 'asc' ? -1 : 1;
        }
        if (aValue > bValue) {
          return sortConfig.direction === 'asc' ? 1 : -1;
        }
        return 0;
      });
    }
    return result;
  }, [items, searchTerm, categoryFilter, sortConfig]);

  const getExpiryStatus = (dateStr: string | null) => {
    if (!dateStr) return { label: 'ไม่มีวันหมดอายุ', color: 'text-gray-500 bg-gray-100' };
    
    // Normalize to start of day for comparison
    const expiryDate = startOfDay(parseISO(dateStr));
    const today = startOfDay(new Date());
    const days = differenceInDays(expiryDate, today);
    
    if (days < 0) return { label: 'หมดอายุแล้ว', color: 'text-white bg-red-700' };
    
    const duration = intervalToDuration({ start: today, end: expiryDate });
    let timeLabel = 'เหลือ ';
    if (duration.years) timeLabel += `${duration.years} ปี `;
    if (duration.months) timeLabel += `${duration.months} เดือน `;
    if (duration.days || (!duration.years && !duration.months)) timeLabel += `${duration.days} วัน`;
    
    if (days <= 7) return { label: timeLabel, color: 'text-white bg-red-500 animate-pulse' };
    if (days <= 30) return { label: timeLabel, color: 'text-white bg-orange-500' };
    if (days <= 90) return { label: timeLabel, color: 'text-gray-900 bg-yellow-400' };
    return { label: timeLabel, color: 'text-green-700 bg-green-100' };
  };

  const handleSaveItem = (e: React.FormEvent) => {
    e.preventDefault();
    
    // Clean up undefined and NaN values for Firestore
    const cleanFormData = { ...formData };
    Object.keys(cleanFormData).forEach(key => {
      const value = cleanFormData[key as keyof typeof cleanFormData];
      if (value === undefined || (typeof value === 'number' && isNaN(value))) {
        delete cleanFormData[key as keyof typeof cleanFormData];
      }
    });

    if (editingItem) {
      const updatedItems = items.map(i => i.id === editingItem.id ? { ...i, ...cleanFormData } as Item : i);
      setItems(updatedItems);
    } else {
      const newItem: Item = {
        ...cleanFormData,
        id: generateId(),
        lastChecked: null
      } as Item;
      setItems([...items, newItem]);
    }
    setIsAddModalOpen(false);
    setEditingItem(null);
    setFormData({ name: '', category: config.categories[0] || '', quantity: 0, minQuantity: 0, barcode: '', unit: '', unitPrice: 0, expiryDate: '', expiryDates: [], location: '', notes: '', checkFrequency: 'Monthly' });
  };

  const handleImportExcel = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: 'binary' });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json(ws) as any[];

        const validItems: Item[] = [];
        const updatedItemsOut: Item[] = [];
        const errors: string[] = [];

        data.forEach((row, index) => {
          const rowNum = index + 2;
          const name = row['ชื่อรายการ'] || row['Name'];
          const categoryVal = row['หมวดหมู่'] || row['Category'];
          const unit = row['หน่วยนับ'] || row['Unit'];
          const location = row['สถานที่จัดเก็บ'] || row['Location'];
          const importId = row['รหัส'] || row['ID'] || null;
          
          if (!name) {
            errors.push(`แถวที่ ${rowNum}: ข้อมูลไม่ครบถ้วน (ต้องมี ชื่อรายการ)`);
            return;
          }

          let frequency: any = 'Monthly';
          const freqVal = row['ความถี่'] || row['ความถี่ในการตรวจสอบ'] || row['Frequency'] || '';
          if (freqVal.includes('วิสัญญี') || freqVal.toLowerCase() === 'daily') frequency = 'Daily';
          else if (freqVal.toLowerCase().includes('sterile') || freqVal.toLowerCase() === 'setsterile') frequency = 'SetSterile';

          let expiryDate = row['วันหมดอายุ'] || row['ExpiryDate'] || null;
          if (expiryDate === 'ไม่มี' || expiryDate === '-') expiryDate = null;
          if (expiryDate && typeof expiryDate === 'number') {
            const date = new Date((expiryDate - (25567 + 2)) * 86400 * 1000);
            expiryDate = date.toISOString().split('T')[0];
          }

          const qStr = row['จำนวน'] !== undefined ? row['จำนวน'] : row['Quantity'];
          const quantity = qStr !== undefined ? Number(qStr) : undefined;
          
          const unitPrice = Number(row['ราคา'] || row['ราคา/หน่วย'] || row['UnitPrice'] || 0);
          const minQuantity = Number(row['จุดสั่งซื้อ'] || row['MinQuantity'] || 0);
          const barcode = String(row['บาร์โค้ด'] || row['Barcode'] || '');
          const notes = String(row['หมายเหตุ'] || row['Notes'] || '');

          // Check if item exists (by ID or Name) AND matches the same frequency
          // ตามที่ผู้ใช้ต้องการ: รายการที่ซ้ำกัน หากความถี่ต่างกัน จะไม่นำไปอัปเดตทับรายการเดิม
          const existingItem = items.find(i => 
             ((importId && i.id === importId) || i.name === String(name)) && 
             i.checkFrequency === frequency
          );

          if (existingItem) {
            // Update existing
            const updatedItem: Item = {
              ...existingItem,
              category: categoryVal ? String(categoryVal) : existingItem.category,
              unit: unit ? String(unit) : existingItem.unit,
              location: location ? String(location) : existingItem.location,
              quantity: quantity !== undefined && !isNaN(quantity as number) ? quantity as number : existingItem.quantity,
              unitPrice: !isNaN(unitPrice) ? unitPrice : existingItem.unitPrice,
              minQuantity: !isNaN(minQuantity) ? minQuantity : existingItem.minQuantity,
              expiryDate: expiryDate ? String(expiryDate) : existingItem.expiryDate,
              checkFrequency: frequency,
              barcode: barcode || existingItem.barcode,
              notes: notes || existingItem.notes
            };
            updatedItemsOut.push(updatedItem);
          } else {
             if (!categoryVal || !unit || !location) {
                errors.push(`แถวที่ ${rowNum}: สร้างรายการใหม่ ข้อมูลไม่ครบ (ต้องมี หมวดหมู่, หน่วยนับ, สถานที่)`);
                return;
             }
             const newItem: Item = {
              id: generateId(),
              name: String(name),
              category: String(categoryVal),
              quantity: quantity !== undefined && !isNaN(quantity as number) ? quantity as number : 0,
              unit: String(unit),
              location: String(location),
              barcode: barcode,
              unitPrice: isNaN(unitPrice) ? 0 : unitPrice,
              minQuantity: isNaN(minQuantity) ? 0 : minQuantity,
              expiryDate: expiryDate ? String(expiryDate) : null,
              checkFrequency: frequency,
              notes: notes,
              lastChecked: null
            };
            validItems.push(newItem);
          }
        });

        setImportSummary({ total: data.length, valid: validItems, updated: updatedItemsOut, errors });
      } catch (error) {
        alert('เกิดข้อผิดพลาดในการอ่านไฟล์: ' + error);
      }
    };
    reader.readAsBinaryString(file);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const confirmImport = () => {
    if (importSummary) {
      const allUpdated = importSummary.updated.reduce((acc, current) => {
        const x = acc.find(item => item.id === current.id);
        if (!x) {
          return acc.concat([current]);
        } else {
          return acc;
        }
      }, [] as Item[]);

      // Update existing
      let newItemsBase = items.map(i => {
         const found = allUpdated.find(u => u.id === i.id);
         return found ? found : i;
      });

      // Append new
      setItems([...newItemsBase, ...importSummary.valid]);
      
      alert(`นำเข้าและอัปเดตข้อมูลสำเร็จ (ระบบเพิ่มใหม่ ${importSummary.valid.length} รายการ, อัปเดตข้อมูลเดิม ${allUpdated.length} รายการ)`);
      setImportSummary(null);
    }
  };

  const handleDeleteItem = (id: string) => {
    setItemToDelete(id);
  };

  const confirmDelete = async () => {
    if (itemToDelete) {
      try {
        const updatedItems = items.filter(i => i.id !== itemToDelete);
        setItems(updatedItems);
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, 'items');
      } finally {
        setItemToDelete(null);
      }
    }
  };

  const openEditModal = (item: Item) => {
    setEditingItem(item);
    const initialFormData = { ...item };
    if (!initialFormData.expiryDates || initialFormData.expiryDates.length === 0) {
      if (initialFormData.expiryDate) {
        initialFormData.expiryDates = [{ id: generateId(), date: initialFormData.expiryDate, quantity: initialFormData.quantity || 1 }];
      } else {
        initialFormData.expiryDates = [];
      }
    }
    setFormData(initialFormData);
    setIsAddModalOpen(true);
  };

  const openCheckModal = (item: Item) => {
    setCheckData({
      itemId: item.id,
      newQuantity: item.quantity,
      notes: ''
    });
    setIsCheckModalOpen(true);
  };

  const handleSaveCheck = (e: React.FormEvent) => {
    e.preventDefault();
    const item = items.find(i => i.id === checkData.itemId);
    if (!item) return;

    const currentShift = getCurrentShift();

    const historyEntry: CheckHistory = {
      id: generateId(),
      itemId: item.id,
      date: new Date().toISOString(),
      shift: currentShift,
      previousQuantity: item.quantity,
      newQuantity: Number(checkData.newQuantity),
      checkedBy: currentUser.uid,
      checkedByName: currentUser.name,
      notes: checkData.notes
    };

    addHistory(historyEntry);
    
    const updatedItems = items.map(i => i.id === item.id ? {
      ...i,
      quantity: Number(checkData.newQuantity),
      lastChecked: new Date().toISOString(),
      lastCheckedShift: currentShift
    } : i);
    
    setItems(updatedItems);

    setIsCheckModalOpen(false);
    setCheckData({ itemId: '', newQuantity: 0, notes: '' });
  };

  return (
    <div className="bg-white rounded-2xl shadow-md border border-gray-100 overflow-hidden">
      <div className="p-6 border-b border-gray-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-gradient-to-r from-white to-blue-50/50">
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-bold text-gray-800 tracking-tight">จัดการคลังสินค้า</h2>
          <span className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white px-2 py-0.5 rounded-md text-xs font-black italic shadow-sm">PRO</span>
        </div>
        <div className="flex gap-2 w-full sm:w-auto">
          <input 
            type="file" 
            ref={fileInputRef} 
            onChange={handleImportExcel} 
            accept=".xlsx, .xls, .csv" 
            className="hidden" 
          />
          <button 
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center justify-center gap-2 px-4 py-2 bg-blue-50 text-blue-700 rounded-xl hover:bg-blue-100 transition-all font-semibold text-sm border border-blue-200 shadow-sm"
            title="นำเข้าข้อมูลปริมาณมากจาก Excel"
          >
            <FileUp size={16} /> นำเข้า Excel (Bulk)
          </button>
          <button 
            onClick={() => exportInventoryToExcel(items)}
            className="flex items-center justify-center gap-2 px-4 py-2 bg-green-50 text-green-700 rounded-xl hover:bg-green-100 transition-all font-semibold text-sm border border-green-200 shadow-sm"
          >
            <Download size={16} /> ส่งออก Excel
          </button>
          <button 
            onClick={() => {
              setEditingItem(null);
              setFormData({ name: '', category: config.categories[0] || '', quantity: 0, minQuantity: 0, barcode: '', unit: '', unitPrice: 0, expiryDate: '', location: '', notes: '', checkFrequency: 'Monthly' });
              setIsAddModalOpen(true);
            }}
            className="flex items-center justify-center gap-2 px-5 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-xl hover:from-blue-700 hover:to-indigo-700 transition-all font-semibold text-sm shadow-md hover:shadow-lg transform hover:-translate-y-0.5"
          >
            <Plus size={18} /> เพิ่มรายการ
          </button>
        </div>
      </div>

      <div className="p-4 bg-gray-50 border-b border-gray-100 flex flex-col sm:flex-row gap-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
          <input 
            type="text" 
            placeholder="ค้นหารายการ หรือ สถานที่จัดเก็บ..." 
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <select 
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="px-4 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
        >
          <option value="All">ทุกหมวดหมู่</option>
          {config.categories.map(cat => (
            <option key={cat} value={cat}>{cat}</option>
          ))}
        </select>
      </div>

      <div className="overflow-x-auto hidden md:block">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-gray-50 text-gray-500 text-sm uppercase tracking-wider">
              <th className="p-4 font-medium border-b border-gray-100 w-16 text-center">คศ.</th>
              <th 
                className="p-4 font-medium border-b border-gray-100 cursor-pointer hover:bg-gray-200 transition-colors"
                onClick={() => requestSort('name')}
              >
                <div className="flex items-center gap-1">
                  ชื่อรายการ
                  {sortConfig?.key === 'name' ? (
                    sortConfig.direction === 'asc' ? <ArrowUp size={14} /> : <ArrowDown size={14} />
                  ) : <ArrowUpDown size={14} className="text-gray-400" />}
                </div>
              </th>
              <th 
                className="p-4 font-medium border-b border-gray-100 cursor-pointer hover:bg-gray-200 transition-colors"
                onClick={() => requestSort('category')}
              >
                <div className="flex items-center gap-1">
                  หมวดหมู่
                  {sortConfig?.key === 'category' ? (
                    sortConfig.direction === 'asc' ? <ArrowUp size={14} /> : <ArrowDown size={14} />
                  ) : <ArrowUpDown size={14} className="text-gray-400" />}
                </div>
              </th>
              <th className="p-4 font-medium border-b border-gray-100">จำนวน</th>
              <th className="p-4 font-medium border-b border-gray-100">ราคา/หน่วย</th>
              <th className="p-4 font-medium border-b border-gray-100">สถานะวันหมดอายุ</th>
              <th 
                className="p-4 font-medium border-b border-gray-100 cursor-pointer hover:bg-gray-200 transition-colors"
                onClick={() => requestSort('location')}
              >
                <div className="flex items-center gap-1">
                  สถานที่จัดเก็บ
                  {sortConfig?.key === 'location' ? (
                    sortConfig.direction === 'asc' ? <ArrowUp size={14} /> : <ArrowDown size={14} />
                  ) : <ArrowUpDown size={14} className="text-gray-400" />}
                </div>
              </th>
              <th className="p-4 font-medium border-b border-gray-100 text-right">จัดการ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {filteredItems.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-8 text-center text-gray-500">ไม่พบรายการสินค้า</td>
              </tr>
            ) : (
              filteredItems.map((item, index) => {
                const status = getExpiryStatus(item.expiryDate);
                return (
                  <tr key={item.id} className="hover:bg-gray-50 transition-colors">
                    <td className="p-4 text-sm text-gray-500 font-medium">{index + 1}</td>
                    <td className="p-4">
                      <p className="font-medium text-gray-800">{item.name}</p>
                      {item.barcode && <p className="text-xs text-blue-600 font-mono mt-0.5">รหัส: {item.barcode}</p>}
                      <p className="text-xs text-gray-500 truncate max-w-[200px] mt-0.5">{item.notes}</p>
                    </td>
                    <td className="p-4">
                      <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-gray-100 text-gray-700">
                        {item.category}
                      </span>
                    </td>
                    <td className="p-4">
                      <div className="flex flex-col">
                        <div>
                          <span className={`font-bold ${item.minQuantity && item.quantity <= item.minQuantity ? 'text-red-600' : 'text-gray-900'}`}>{item.quantity}</span> 
                          <span className="text-gray-500 text-sm ml-1">{item.unit}</span>
                        </div>
                        {item.minQuantity !== undefined && item.minQuantity > 0 && (
                          <span className="text-xs text-gray-400 mt-0.5">จุดสั่งซื้อ: {item.minQuantity}</span>
                        )}
                        {item.minQuantity !== undefined && item.quantity <= item.minQuantity && (
                          <span className="text-xs font-bold text-red-500 mt-0.5 flex items-center gap-1">
                            <AlertTriangle size={10} /> ของใกล้หมด
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-4 text-sm text-gray-600">
                      {item.unitPrice !== undefined ? `฿${item.unitPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '-'}
                    </td>
                    <td className="p-4">
                      {item.expiryDates && item.expiryDates.length > 0 ? (
                        <div className="flex flex-col gap-1">
                          {item.expiryDates.map(lot => (
                            <div key={lot.id} className="flex flex-col gap-0.5 mb-1 bg-gray-50 p-1.5 rounded">
                              <div className="text-[10px] text-gray-500 flex justify-between">
                                <span>Exp: {lot.date}</span>
                                <span>Qty: {lot.quantity}</span>
                              </div>
                              {getExpiryStatus(lot.date) && (
                                <div className="w-fit">
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${getExpiryStatus(lot.date)?.color}`}>
                                    {getExpiryStatus(lot.date)?.label}
                                  </span>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : status ? (
                        <div>
                          <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${status.color}`}>
                            {status.label}
                          </span>
                          {item.expiryDate && <p className="text-xs text-gray-500 mt-1">{item.expiryDate}</p>}
                        </div>
                      ) : (
                        <span className="text-gray-400 text-xs">-</span>
                      )}
                    </td>
                    <td className="p-4 text-sm text-gray-600">{item.location}</td>
                    <td className="p-4 flex justify-end gap-2">
                       {currentUser.role !== 'viewer' ? (
                          <>
                            <button 
                              onClick={() => openCheckModal(item)}
                              className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-md transition-colors"
                              title="ตรวจเช็คสต๊อก"
                            >
                              <CheckSquare size={18} />
                            </button>
                            <button 
                              onClick={() => openEditModal(item)}
                              className="p-1.5 text-gray-600 hover:bg-gray-100 rounded-md transition-colors"
                              title="แก้ไขรายการ"
                            >
                              <Edit2 size={18} />
                            </button>
                            <button 
                              onClick={() => handleDeleteItem(item.id)}
                              className="p-1.5 text-red-600 hover:bg-red-50 rounded-md transition-colors"
                              title="ลบรายการ"
                            >
                              <Trash2 size={18} />
                            </button>
                          </>
                       ) : (
                          <span className="text-xs text-gray-400 font-medium">ดูข้อมูลเท่านั้น</span>
                       )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
          {filteredItems.length > 0 && (
            <tfoot className="bg-gray-50 font-bold border-t border-gray-200">
              <tr>
                <td colSpan={4} className="p-4 text-right text-gray-700">มูลค่ารวมของรายการที่แสดง:</td>
                <td className="p-4 text-blue-700">
                  ฿{filteredItems.reduce((sum, item) => sum + ((item.unitPrice || 0) * item.quantity), 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </td>
                <td colSpan={3}></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {/* Mobile Card View (Visible only on mobile) */}
      <div className="md:hidden divide-y divide-gray-100">
        {filteredItems.length === 0 ? (
          <div className="p-12 text-center text-gray-500 bg-white">
            <PackageSearch size={48} className="mx-auto mb-3 opacity-20" />
            <p className="font-semibold italic">ไม่พบรายการที่คุณค้นหา</p>
          </div>
        ) : (
          filteredItems.map((item, index) => {
            const status = getExpiryStatus(item.expiryDate);
            return (
              <div key={item.id} className="p-4 bg-white hover:bg-blue-50/30 transition-colors">
                <div className="flex justify-between items-start gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-[10px] font-black text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded leading-none">#{index + 1}</span>
                      <h3 className="font-black text-gray-900 truncate leading-tight uppercase tracking-tight">{item.name}</h3>
                    </div>
                    <div className="flex flex-wrap gap-1.5 mb-2">
                       <span className="px-2 py-0.5 bg-gray-100 text-gray-600 rounded text-[10px] font-bold uppercase tracking-wider">{item.category}</span>
                       <span className="px-2 py-0.5 bg-amber-50 text-amber-700 border border-amber-100 rounded text-[10px] font-bold uppercase tracking-wider flex items-center gap-1">
                         📍 {item.location || 'ไม่ระบุที่เก็บ'}
                       </span>
                    </div>
                  </div>
                  
                  {currentUser.role !== 'viewer' && (
                    <div className="flex gap-1 shrink-0">
                      <button onClick={() => openCheckModal(item)} className="p-2.5 bg-blue-50 text-blue-600 rounded-xl border border-blue-100 active:scale-90 transition-all">
                        <CheckSquare size={18} />
                      </button>
                      <button onClick={() => openEditModal(item)} className="p-2.5 bg-gray-50 text-gray-600 rounded-xl border border-gray-100 active:scale-90 transition-all">
                        <Edit2 size={18} />
                      </button>
                      <button onClick={() => handleDeleteItem(item.id)} className="p-2.5 bg-red-50 text-red-600 rounded-xl border border-red-100 active:scale-90 transition-all">
                        <Trash2 size={18} />
                      </button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 mt-4">
                  <div className="bg-gray-50 rounded-2xl p-3 border border-gray-100">
                    <p className="text-[9px] font-black text-gray-400 uppercase mb-1 tracking-widest">คงเหลือ / จุดสั่งซื้อ</p>
                    <div className="flex items-baseline gap-1">
                      <span className={`text-xl font-black ${item.minQuantity && item.quantity <= item.minQuantity ? 'text-red-600 animate-pulse' : 'text-gray-900'}`}>
                        {item.quantity}
                      </span>
                      <span className="text-xs font-bold text-gray-500 uppercase">{item.unit}</span>
                    </div>
                    {item.minQuantity !== undefined && item.minQuantity > 0 && (
                      <p className="text-[10px] text-gray-400 font-bold mt-1">Min: {item.minQuantity}</p>
                    )}
                  </div>

                  <div className="bg-gray-50 rounded-2xl p-3 border border-gray-100 text-right">
                    <p className="text-[9px] font-black text-gray-400 uppercase mb-1 tracking-widest">ราคาประเมิน</p>
                    <p className="text-xl font-black text-blue-700 tracking-tighter">
                      ฿{(item.unitPrice || 0).toLocaleString()}
                    </p>
                    <p className="text-[10px] text-gray-400 font-bold mt-1">ต่อหน่วย</p>
                  </div>
                </div>

                <div className="mt-3">
                  <p className="text-[9px] font-black text-gray-400 uppercase mb-2 tracking-widest">สถานะ Lot / วันหมดอายุ</p>
                  <div className="space-y-2">
                    {item.expiryDates && item.expiryDates.length > 0 ? (
                      <div className="grid grid-cols-1 gap-1.5">
                        {item.expiryDates.map((lot, idx) => {
                           const lotStatus = getExpiryStatus(lot.date);
                           return (
                             <div key={idx} className="flex items-center justify-between bg-white border border-gray-100 p-2 rounded-xl text-xs">
                               <span className="font-bold font-mono text-gray-600">{lot.date || 'ไม่มีวันระบุ'}</span>
                               <div className="flex items-center gap-2">
                                 <span className="font-black text-blue-600">{lot.quantity} {item.unit}</span>
                                 {lotStatus && (
                                   <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${lotStatus.color}`}>
                                     {lotStatus.label}
                                   </span>
                                 )}
                               </div>
                             </div>
                           );
                        })}
                      </div>
                    ) : status ? (
                      <div className={`flex items-center justify-between p-2 rounded-xl border ${status.color.includes('red') ? 'bg-red-50 border-red-100' : 'bg-green-50 border-green-100'}`}>
                        <span className="text-xs font-black">{item.expiryDate || 'N/A'}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${status.color}`}>
                          {status.label}
                        </span>
                      </div>
                    ) : (
                      <div className="text-center py-2 bg-gray-50 rounded-xl border border-dashed border-gray-200">
                        <span className="text-[10px] font-bold text-gray-400 italic italic">ไม่มีข้อมูลล็อตวันหมดอายุ</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
        
        {filteredItems.length > 0 && (
          <div className="p-5 bg-gradient-to-br from-blue-600 to-indigo-700 text-white rounded-t-3xl shadow-xl flex justify-between items-center mt-2">
            <div className="flex items-center gap-2">
               <div className="p-2 bg-white/20 rounded-lg"><PackageSearch size={20} /></div>
               <span className="text-xs font-black uppercase tracking-wider opacity-80">มูลค่ารวมสต๊อก</span>
            </div>
            <span className="text-2xl font-black tracking-tighter">
              ฿{filteredItems.reduce((sum, item) => sum + ((item.unitPrice || 0) * item.quantity), 0).toLocaleString()}
            </span>
          </div>
        )}
      </div>

      {/* Add/Edit Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="p-6 border-b border-gray-100">
              <h3 className="text-lg font-semibold">{editingItem ? 'แก้ไขรายการ' : 'เพิ่มรายการใหม่'}</h3>
            </div>
            <form onSubmit={handleSaveItem} className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">ชื่อรายการ *</label>
                  <input required type="text" value={formData.name} onChange={e => setFormData({...formData, name: e.target.value})} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">รหัสบาร์โค้ด</label>
                  <input type="text" value={formData.barcode || ''} onChange={e => setFormData({...formData, barcode: e.target.value})} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500" placeholder="สแกนหรือพิมพ์รหัส" />
                </div>
              </div>
              <div className="grid grid-cols-4 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">จำนวน {(formData.expiryDates && formData.expiryDates.length > 0) && <span className="text-blue-500 text-xs">(รวมอัตโนมัติ)</span>} *</label>
                  <input required type="number" min="0" value={formData.quantity} onChange={e => setFormData({...formData, quantity: Number(e.target.value)})} readOnly={formData.expiryDates && formData.expiryDates.length > 0} className={`w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 ${(formData.expiryDates && formData.expiryDates.length > 0) ? 'bg-gray-100 text-gray-500' : ''}`} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">จุดสั่งซื้อ</label>
                  <input type="number" min="0" value={formData.minQuantity || 0} onChange={e => setFormData({...formData, minQuantity: Number(e.target.value)})} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500" title="แจ้งเตือนเมื่อจำนวนเหลือน้อยกว่าหรือเท่ากับค่านี้" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">หน่วย *</label>
                  <input required type="text" value={formData.unit} onChange={e => setFormData({...formData, unit: e.target.value})} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500" placeholder="เช่น กล่อง" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">ราคา/หน่วย</label>
                  <input type="number" min="0" step="0.01" value={formData.unitPrice || ''} onChange={e => setFormData({...formData, unitPrice: Number(e.target.value)})} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">หมวดหมู่ *</label>
                  <select required value={formData.category} onChange={e => setFormData({...formData, category: e.target.value})} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500">
                    {config.categories.map(cat => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">สถานที่จัดเก็บ *</label>
                  <input required type="text" value={formData.location} onChange={e => setFormData({...formData, location: e.target.value})} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500" placeholder="เช่น ตู้ A" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">ความถี่ในการตรวจสอบ *</label>
                  <select required value={formData.checkFrequency} onChange={e => setFormData({...formData, checkFrequency: e.target.value as any})} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500">
                    <option value="Daily">วิสัญญี</option>
                    <option value="SetSterile">Set sterile</option>
                    <option value="Monthly">ตรวจสอบทุกเดือน (สต๊อกในตู้)</option>
                  </select>
                </div>
              </div>
              
              <div className="bg-blue-50 p-4 rounded-lg border border-blue-100">
                <div className="flex justify-between items-center mb-2">
                  <label className="block text-sm font-bold text-blue-800">วันหมดอายุแต่ละ Lot</label>
                  <button type="button" onClick={() => {
                    setFormData({...formData, expiryDates: [...(formData.expiryDates || []), { id: generateId(), date: '', quantity: formData.quantity || 1 }]});
                  }} className="text-xs flex items-center gap-1 bg-white text-blue-600 px-2 py-1 rounded shadow-sm hover:bg-blue-50">
                    <Plus size={14} /> เพิ่ม Lot
                  </button>
                </div>
                {(!formData.expiryDates || formData.expiryDates.length === 0) && (
                  <div className="text-sm text-blue-500 text-center py-2 bg-white rounded border border-dashed border-blue-200">ยังไม่มีข้อมูลวันหมดอายุ กดปุ่มเพิ่ม Lot ด้านบน</div>
                )}
                {formData.expiryDates?.map((lot, idx) => (
                  <div key={lot.id} className="flex gap-2 mb-2 items-end">
                    <div className="flex-1">
                      <label className="block text-xs text-blue-700 mb-1">วันหมดอายุ {idx + 1}</label>
                      <input type="date" required value={lot.date} onChange={e => {
                        const newDates = [...(formData.expiryDates || [])];
                        newDates[idx] = { ...newDates[idx], date: e.target.value };
                        setFormData({...formData, expiryDates: newDates});
                      }} className="w-full px-2 py-1.5 text-sm border border-blue-300 rounded focus:ring-1 focus:ring-blue-500 focus:border-blue-500" />
                    </div>
                    <div className="w-24">
                      <label className="block text-xs text-blue-700 mb-1">จำนวน</label>
                      <input type="number" min="1" required value={lot.quantity} onChange={e => {
                        const newDates = [...(formData.expiryDates || [])];
                        newDates[idx] = { ...newDates[idx], quantity: Number(e.target.value) };
                        const total = newDates.reduce((sum, d) => sum + (d.quantity || 0), 0);
                        setFormData({...formData, expiryDates: newDates, quantity: total});
                      }} className="w-full px-2 py-1.5 text-sm border border-blue-300 rounded focus:ring-1 focus:ring-blue-500 focus:border-blue-500" />
                    </div>
                    <button type="button" onClick={() => {
                      const newDates = (formData.expiryDates || []).filter(d => d.id !== lot.id);
                      let total = newDates.reduce((sum, d) => sum + (d.quantity || 0), 0);
                      if (newDates.length === 0) total = formData.quantity || 0;
                      setFormData({...formData, expiryDates: newDates, quantity: total});
                    }} className="p-1.5 text-red-500 hover:bg-red-50 rounded mb-0.5">
                      <Trash2 size={18} />
                    </button>
                  </div>
                ))}
                {formData.expiryDates && formData.expiryDates.length > 0 && (
                  <div className="text-xs text-blue-600 mt-2">* จำนวนรวมจะถูกคำนวณอัตโนมัติจาก Lot ทั้งหมด</div>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">หมายเหตุ</label>
                <textarea value={formData.notes} onChange={e => setFormData({...formData, notes: e.target.value})} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500" rows={2}></textarea>
              </div>
              <div className="flex justify-end gap-3 pt-4">
                <button type="button" onClick={() => setIsAddModalOpen(false)} className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">ยกเลิก</button>
                <button type="submit" className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors">บันทึกรายการ</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Check Stock Modal */}
      {isCheckModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="p-6 border-b border-gray-100">
              <h3 className="text-lg font-semibold">บันทึกการตรวจเช็คสต๊อก</h3>
              <p className="text-sm text-gray-500 mt-1">รายการ: {items.find(i => i.id === checkData.itemId)?.name}</p>
              <p className="text-xs text-blue-600 mt-1 font-medium">ผู้ตรวจเช็ค: {currentUser.name}</p>
            </div>
            <form onSubmit={handleSaveCheck} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">จำนวนที่นับได้จริง *</label>
                <input required type="number" min="0" value={checkData.newQuantity} onChange={e => setCheckData({...checkData, newQuantity: Number(e.target.value)})} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">หมายเหตุ/ข้อสังเกต</label>
                <textarea value={checkData.notes} onChange={e => setCheckData({...checkData, notes: e.target.value})} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500" rows={2} placeholder="เช่น พบสินค้าชำรุด 2 ชิ้น"></textarea>
              </div>
              <div className="flex justify-end gap-3 pt-4">
                <button type="button" onClick={() => setIsCheckModalOpen(false)} className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">ยกเลิก</button>
                <button type="submit" className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors">บันทึกข้อมูล</button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={!!itemToDelete}
        title="ลบรายการสินค้า"
        message="คุณแน่ใจหรือไม่ว่าต้องการลบรายการนี้? ข้อมูลที่ถูกลบจะไม่สามารถกู้คืนได้"
        onConfirm={confirmDelete}
        onCancel={() => setItemToDelete(null)}
      />

      {/* Import Summary Modal */}
      {importSummary && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col">
            <div className="p-6 border-b border-gray-100 bg-blue-50">
              <h3 className="text-xl font-bold text-blue-900 flex items-center gap-2">
                <FileUp size={24} /> ตรวจสอบข้อมูลก่อนนำเข้า
              </h3>
              <p className="text-sm text-blue-700 mt-1">พบข้อมูลทั้งหมด {importSummary.total} รายการ (พร้อมนำเข้า {importSummary.valid.length} รายการ)</p>
            </div>
            
            <div className="p-6 overflow-y-auto flex-1">
              {importSummary.errors.length > 0 && (
                <div className="mb-6 bg-red-50 border border-red-100 rounded-xl p-4">
                  <h4 className="text-sm font-bold text-red-700 flex items-center gap-2 mb-2">
                    <AlertTriangle size={16} /> ข้อผิดพลาดที่พบ ({importSummary.errors.length})
                  </h4>
                  <ul className="text-xs text-red-600 space-y-1 max-h-40 overflow-y-auto">
                    {importSummary.errors.map((err, i) => <li key={i}>• {err}</li>)}
                  </ul>
                </div>
              )}

              <div className="bg-blue-50/50 rounded-xl p-4 mb-6 border border-blue-100">
                <h4 className="text-sm font-bold text-blue-800 flex items-center gap-2 mb-3">
                   <Info size={16} /> คอลัมน์ที่สามารถใช้ในการอัปเดต / นำเข้า
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {['ชื่อรายการ หรือ รหัส', 'จำนวน', 'ราคา', 'วันหมดอายุ', 'จุดสั่งซื้อ', 'ความถี่'].map(col => (
                    <div key={col} className="bg-white py-1.5 px-3 rounded-lg text-xs font-semibold text-gray-700 shadow-sm border border-blue-100 flex items-center gap-2">
                      <div className="w-1.5 h-1.5 bg-green-500 rounded-full"></div> {col}
                    </div>
                  ))}
                </div>
                <div className="mt-3 text-xs text-blue-700">
                  หาก "ชื่อรายการ" ตรงกับระบบเดิม ระบบจะอัปเดตข้อมูลให้ทันที (บังคับอัปเดต ราคา, วันหมดอายุ, ความถี่ ฯลฯ)
                </div>
              </div>

              {importSummary.valid.length > 0 && (
                <div className="mb-6">
                  <h4 className="text-sm font-bold text-green-700 mb-2 bg-green-50 py-1.5 px-3 rounded-md">
                    + สร้างรายการใหม่ ({importSummary.valid.length} รายการ)
                  </h4>
                  <div className="space-y-2">
                    {importSummary.valid.slice(0, 5).map((item, i) => (
                      <div key={i} className="flex items-center justify-between p-3 bg-white rounded-xl border border-gray-200 text-sm">
                        <span className="font-semibold text-gray-700">{item.name}</span>
                        <span className="text-green-600 font-bold text-xs">{item.quantity} {item.unit}</span>
                      </div>
                    ))}
                    {importSummary.valid.length > 5 && <p className="text-xs text-gray-400 text-center mt-2 italic">... และสร้างใหม่อีก {importSummary.valid.length - 5} รายการ</p>}
                  </div>
                </div>
              )}

              {importSummary.updated.length > 0 && (
                <div>
                  <h4 className="text-sm font-bold text-yellow-700 mb-2 bg-yellow-50 py-1.5 px-3 rounded-md">
                    ⚡ อัปเดตและบังคับเปลี่ยนข้อมูลใหม่ของรายการเดิม ({importSummary.updated.length} รายการ)
                  </h4>
                  <div className="space-y-2">
                    {importSummary.updated.slice(0, 5).map((item, i) => (
                      <div key={i} className="flex items-center justify-between p-3 bg-white rounded-xl border border-gray-200 text-sm">
                        <div className="flex flex-col">
                           <span className="font-semibold text-gray-700">{item.name}</span>
                        </div>
                        <span className="text-yellow-600 font-bold text-xs">อัปเดตข้อมูล</span>
                      </div>
                    ))}
                    {importSummary.updated.length > 5 && <p className="text-xs text-gray-400 text-center mt-2 italic">... และอัปเดตอีก {importSummary.updated.length - 5} รายการ</p>}
                  </div>
                </div>
              )}
            </div>

            <div className="p-6 border-t border-gray-100 flex justify-end gap-3 bg-gray-50">
              <button 
                onClick={() => setImportSummary(null)} 
                className="px-6 py-2.5 text-gray-600 hover:bg-gray-200 rounded-xl transition-all font-bold text-sm"
              >
                ยกเลิก
              </button>
              <button 
                onClick={confirmImport} 
                className="px-8 py-2.5 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition-all font-bold text-sm shadow-lg hover:shadow-xl active:scale-95 flex items-center gap-2"
                disabled={importSummary.valid.length === 0 && importSummary.updated.length === 0}
              >
                ยืนยันการบันทึกข้อมูล
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
