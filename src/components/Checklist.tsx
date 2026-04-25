import React, { useState, useMemo, useEffect } from 'react';
import { Item, CheckHistory, Shift, User, AppConfig, CheckFrequency } from '../types';
import { getCurrentShift } from '../utils/shift';
import { generateId } from '../utils/storage';
import { CheckSquare, AlertCircle, Edit2, Plus, X, AlertTriangle, Calendar, Trash2, CheckCircle2, ListChecks } from 'lucide-react';
import { differenceInDays, parseISO, intervalToDuration, format } from 'date-fns';
import { th } from 'date-fns/locale';

interface ChecklistProps {
  items: Item[];
  setItems: (items: Item[]) => void;
  addHistory: (history: CheckHistory) => void;
  currentUser: User;
  config: AppConfig;
  isAdmin: boolean;
  mode: 'shift' | 'monthly';
}

export const Checklist: React.FC<ChecklistProps> = ({ items, setItems, addHistory, currentUser, config, isAdmin, mode }) => {
  const [selectedShift, setSelectedShift] = useState<Shift>(getCurrentShift());
  const [checkFrequency, setCheckFrequency] = useState<CheckFrequency>(mode === 'monthly' ? 'Monthly' : 'Daily');
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    setCheckFrequency(mode === 'monthly' ? 'Monthly' : 'Daily');
  }, [mode]);

  // Edit Modal states
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<Item | null>(null);
  const [formData, setFormData] = useState<Partial<Item>>({
    name: '', category: config.categories[0] || '', quantity: 0, unit: '', unitPrice: 0, expiryDate: '', expiryDates: [], location: '', notes: '', checkFrequency: 'Monthly'
  });

  const todayStr = new Date().toISOString().split('T')[0];

  const uncheckedItems = useMemo(() => {
    return items.filter(item => {
      if (item.checkFrequency !== checkFrequency) return false;
      if (!item.lastChecked) return true;
      const checkedDateStr = item.lastChecked.split('T')[0];
      return !(checkedDateStr === todayStr && item.lastCheckedShift === selectedShift);
    });
  }, [items, selectedShift, todayStr, checkFrequency]);

  const groupedItems = useMemo(() => {
    const groups: Record<string, Item[]> = {};
    uncheckedItems.forEach(item => {
      if (!groups[item.category]) groups[item.category] = [];
      groups[item.category].push(item);
    });
    return groups;
  }, [uncheckedItems]);

  const handleQuantityChange = (id: string, val: string) => {
    setQuantities(prev => ({ ...prev, [id]: Number(val) }));
  };

  const handleNoteChange = (id: string, val: string) => {
    setNotes(prev => ({ ...prev, [id]: val }));
  };

  const handleCheckItem = (item: Item) => {
    const newQty = quantities[item.id] !== undefined ? quantities[item.id] : item.quantity;
    const note = notes[item.id] || '';

    const historyEntry: CheckHistory = {
      id: generateId(),
      itemId: item.id,
      date: new Date().toISOString(),
      shift: selectedShift,
      previousQuantity: item.quantity,
      newQuantity: newQty,
      checkedBy: currentUser.uid,
      checkedByName: currentUser.name,
      notes: note
    };

    addHistory(historyEntry);
    
    const updatedItems = items.map(i => i.id === item.id ? {
      ...i,
      quantity: newQty,
      lastChecked: new Date().toISOString(),
      lastCheckedShift: selectedShift
    } : i);
    
    setItems(updatedItems);

    // Clear local state for this item
    setQuantities(prev => { const next = {...prev}; delete next[item.id]; return next; });
    setNotes(prev => { const next = {...prev}; delete next[item.id]; return next; });
  };

  const handleSaveAllUnchecked = () => {
    if (uncheckedItems.length === 0) return;
    
    const confirmMessage = `คุณต้องการบันทึกการตรวจเช็คที่เหลือทั้งหมด (${uncheckedItems.length} รายการ) หรือไม่?\nระบบจะใช้ค่าจำนวนที่ระบุไว้ในช่องกรอกข้อมูล หรือใช้ค่าจำนวนเดิมหากไม่ได้ระบุ`;
    if (!window.confirm(confirmMessage)) return;

    const currentShift = selectedShift;
    const now = new Date().toISOString();
    const batchHistory: CheckHistory[] = [];
    const updatedIds = new Set<string>();

    const updatedItems = items.map(item => {
      const isUnchecked = uncheckedItems.some(ui => ui.id === item.id);
      if (isUnchecked) {
        const newQty = quantities[item.id] !== undefined ? quantities[item.id] : item.quantity;
        const note = notes[item.id] || '';
        
        batchHistory.push({
          id: generateId(),
          itemId: item.id,
          date: now,
          shift: currentShift,
          previousQuantity: item.quantity,
          newQuantity: newQty,
          checkedBy: currentUser.uid,
          checkedByName: currentUser.name,
          notes: note
        });

        updatedIds.add(item.id);
        return {
          ...item,
          quantity: newQty,
          lastChecked: now,
          lastCheckedShift: currentShift
        };
      }
      return item;
    });

    // Execute batch save (handled by App component's setHistory/setItems which are passed down or should be)
    // Actually we need to call addHistory multiple times or add a batch function.
    // For simplicity with current architecture, we'll just loop.
    batchHistory.forEach(h => addHistory(h));
    setItems(updatedItems);
    
    // Clear local states
    setQuantities({});
    setNotes({});
    
    alert(`บันทึกสำเร็จทั้งหมด ${batchHistory.length} รายการ`);
  };

  const handleFillAllDefaults = () => {
    const newQuantities: Record<string, number> = { ...quantities };
    uncheckedItems.forEach(item => {
      if (newQuantities[item.id] === undefined) {
        newQuantities[item.id] = item.quantity;
      }
    });
    setQuantities(newQuantities);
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
    setIsEditModalOpen(true);
  };

  const handleSaveItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (editingItem) {
      const updatedItems = items.map(i => i.id === editingItem.id ? { ...i, ...formData } as Item : i);
      setItems(updatedItems);
    }
    setIsEditModalOpen(false);
    setEditingItem(null);
  };

  const getExpiryStatus = (dateStr: string | null) => {
    if (!dateStr) return null;
    
    const expiryDate = parseISO(dateStr);
    const today = new Date();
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

  const expiryAlerts = useMemo(() => {
    const frequencyItems = items.filter(item => item.checkFrequency === checkFrequency);
    const expired = frequencyItems.filter(item => {
      // Check array of dates (Set Sterile style)
      if (item.expiryDates && item.expiryDates.length > 0) {
        return item.expiryDates.some(lot => lot.date && differenceInDays(parseISO(lot.date), new Date()) < 0);
      }
      // Check single date
      if (!item.expiryDate) return false;
      return differenceInDays(parseISO(item.expiryDate), new Date()) < 0;
    });
    const nearing = frequencyItems.filter(item => {
      // Check array of dates
      if (item.expiryDates && item.expiryDates.length > 0) {
        return item.expiryDates.some(lot => {
          if (!lot.date) return false;
          const days = differenceInDays(parseISO(lot.date), new Date());
          return days >= 0 && days <= 30;
        });
      }
      // Check single date
      if (!item.expiryDate) return false;
      const days = differenceInDays(parseISO(item.expiryDate), new Date());
      return days >= 0 && days <= 30;
    });
    return { expired, nearing };
  }, [items, checkFrequency]);

  const totalItemsCount = useMemo(() => {
    return items.filter(item => item.checkFrequency === checkFrequency).length;
  }, [items, checkFrequency]);

  const checkedItemsCount = totalItemsCount - uncheckedItems.length;
  const progressPercentage = totalItemsCount > 0 ? Math.round((checkedItemsCount / totalItemsCount) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Expiry Alerts */}
      {(expiryAlerts.expired.length > 0 || expiryAlerts.nearing.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {expiryAlerts.expired.length > 0 && (
            <div className="bg-red-50 border-l-4 border-red-500 p-4 rounded-r-xl shadow-sm flex items-start gap-3">
              <AlertCircle className="text-red-500 mt-0.5" size={24} />
              <div>
                <h3 className="text-red-800 font-bold">มีรายการหมดอายุแล้ว! ({expiryAlerts.expired.length} รายการ)</h3>
                <p className="text-red-600 text-sm mt-1">กรุณาตรวจสอบและคัดแยกออกจากคลังทันที</p>
              </div>
            </div>
          )}
          {expiryAlerts.nearing.length > 0 && (
            <div className="bg-orange-50 border-l-4 border-orange-500 p-4 rounded-r-xl shadow-sm flex items-start gap-3">
              <AlertCircle className="text-orange-500 mt-0.5" size={24} />
              <div>
                <h3 className="text-orange-800 font-bold">มีรายการใกล้หมดอายุ ({expiryAlerts.nearing.length} รายการ)</h3>
                <p className="text-orange-600 text-sm mt-1">รายการที่จะหมดอายุภายใน 30 วัน กรุณาวางแผนการใช้งาน</p>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="bg-white rounded-2xl shadow-md border border-gray-100 overflow-hidden">
      <div className="p-6 border-b border-gray-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-gradient-to-r from-white to-blue-50/50">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-gradient-to-br from-blue-600 to-indigo-700 text-white rounded-xl shadow-sm">
            <CheckSquare size={24} />
          </div>
          <div>
            <div className="flex items-center gap-3">
              <h2 className="text-xl font-bold text-gray-800 tracking-tight">
                {mode === 'monthly' ? 'เช็คลิสต์ประจำเดือน' : 'เช็คลิสต์ประจำเวร'}
              </h2>
              <span className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white px-2 py-0.5 rounded-md text-xs font-black italic shadow-sm">PRO</span>
            </div>
            <p className="text-sm text-gray-500 mt-1">ผู้ตรวจเช็ค: <span className="font-semibold text-gray-700">{currentUser.name}</span></p>
          </div>
        </div>
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
          <div className="flex items-center gap-2 px-3 py-1.5 bg-blue-50 rounded-lg border border-blue-100 shadow-sm">
            <Calendar size={16} className="text-blue-600" />
            <span className="text-sm font-bold text-blue-800">
              วันที่ {format(new Date(), 'd MMMM yyyy', { locale: th })} | เวร{selectedShift}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <label className="text-sm font-medium text-gray-700">ประเภทการตรวจ:</label>
            <div className="flex bg-gray-100 p-1 rounded-lg">
              {mode === 'monthly' ? (
                <button
                  className="px-3 py-1.5 text-xs font-medium rounded-md transition-all bg-white text-blue-600 shadow-sm"
                >
                  ทุกเดือน (สต๊อกตู้)
                </button>
              ) : (
                <>
                  <button
                    onClick={() => setCheckFrequency('Daily')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all ${
                      checkFrequency === 'Daily' ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'
                    }`}
                  >
                    วิสัญญี
                  </button>
                  <button
                    onClick={() => setCheckFrequency('SetSterile')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-all ${
                      checkFrequency === 'SetSterile' ? 'bg-white text-blue-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'
                    }`}
                  >
                    Set sterile
                  </button>
                </>
              )}
            </div>
          </div>
          <div className="flex items-center gap-3">
            <label className="text-sm font-medium text-gray-700">เลือกเวร:</label>
            <select 
              value={selectedShift}
              onChange={(e) => setSelectedShift(e.target.value as Shift)}
              className="px-4 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white font-medium"
            >
              <option value="เช้า">เวรเช้า (08:00 - 16:00)</option>
              <option value="บ่าย">เวรบ่าย (16:00 - 00:00)</option>
              <option value="ดึก">เวรดึก (00:00 - 08:00)</option>
            </select>
          </div>
          <div className="flex gap-2 w-full lg:w-auto mt-2 sm:mt-0">
             <button
              onClick={handleFillAllDefaults}
              className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-3 py-2 bg-gray-100 text-gray-700 rounded-xl hover:bg-gray-200 transition-all font-semibold text-xs border border-gray-200"
              title="ใส่ค่าจำนวนเดิมให้กับทุกรายการที่ยังไม่ได้กรอก"
            >
              <ListChecks size={14} /> ใส่ค่าปกติทั้งหมด
            </button>
            <button
              onClick={handleSaveAllUnchecked}
              disabled={uncheckedItems.length === 0}
              className={`flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2 rounded-xl transition-all font-bold text-xs shadow-sm ${
                uncheckedItems.length === 0 
                ? 'bg-gray-100 text-gray-400 cursor-not-allowed' 
                : 'bg-gradient-to-r from-orange-500 to-red-600 text-white hover:shadow-md'
              }`}
            >
              <CheckCircle2 size={16} /> บันทึกที่เหลือทั้งหมด ({uncheckedItems.length})
            </button>
          </div>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="px-6 py-4 bg-gray-50 border-b border-gray-100">
        <div className="flex justify-between items-center mb-2">
          <span className="text-sm font-medium text-gray-700">ความคืบหน้าการตรวจเช็ค</span>
          <span className="text-sm font-bold text-blue-600">{checkedItemsCount} / {totalItemsCount} ({progressPercentage}%)</span>
        </div>
        <div className="w-full bg-gray-200 rounded-full h-2.5 overflow-hidden">
          <div 
            className="bg-gradient-to-r from-blue-500 to-indigo-600 h-2.5 rounded-full transition-all duration-500 ease-out" 
            style={{ width: `${progressPercentage}%` }}
          ></div>
        </div>
      </div>

      <div className="p-4 bg-yellow-50 border-b border-yellow-100 flex items-center gap-3">
        <AlertCircle className="text-yellow-600" size={20} />
        <p className="text-sm text-yellow-800 font-medium">
          มีรายการที่ยังไม่ได้ตรวจเช็คในเวรนี้จำนวน {uncheckedItems.length} รายการ
        </p>
      </div>

      <div className="overflow-x-auto hidden md:block">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-gray-50 text-gray-500 text-sm uppercase tracking-wider">
              <th className="p-4 font-medium border-b border-gray-100 w-16 text-center">คศ.</th>
              <th className="p-4 font-medium border-b border-gray-100">ชื่อรายการ</th>
              <th className="p-4 font-medium border-b border-gray-100">สถานที่</th>
              <th className="p-4 font-medium border-b border-gray-100">จำนวนเดิม</th>
              <th className="p-4 font-medium border-b border-gray-100">สถานะวันหมดอายุ</th>
              <th className="p-4 font-medium border-b border-gray-100">จำนวนที่นับได้</th>
              <th className="p-4 font-medium border-b border-gray-100">หมายเหตุ</th>
              <th className="p-4 font-medium border-b border-gray-100 text-right">จัดการ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {uncheckedItems.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-8 text-center text-green-600 font-medium">
                  <div className="flex flex-col items-center justify-center gap-2">
                    <CheckSquare size={32} />
                    ตรวจเช็คครบทุกรายการแล้วสำหรับประเภทนี้ในเวรนี้
                  </div>
                </td>
              </tr>
            ) : (
              (Object.entries(groupedItems) as [string, Item[]][]).map(([category, categoryItems]) => {
                // Calculate global index for items across categories if needed, 
                // but usually per-category index is fine or global index in the filtered list.
                // Let's use the index from the uncheckedItems list to be consistent.
                
                return (
                  <React.Fragment key={category}>
                    <tr className="bg-gray-50/50">
                      <td colSpan={8} className="p-3 font-bold text-blue-700 text-sm border-y border-gray-100">
                        หมวดหมู่: {category}
                      </td>
                    </tr>
                    {categoryItems.map(item => {
                      const globalIndex = uncheckedItems.findIndex(i => i.id === item.id) + 1;
                      return (
                        <tr key={item.id} className="hover:bg-gray-50 transition-colors">
                          <td className="p-4 text-sm text-gray-500 font-medium">{globalIndex}</td>
                          <td className="p-4">
                            <p className="font-medium text-gray-800">{item.name}</p>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {item.minQuantity !== undefined && item.quantity <= item.minQuantity && (
                            <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-red-100 text-red-700 flex items-center gap-1">
                              <AlertTriangle size={10} /> ใกล้หมด (จุดสั่งซื้อ: {item.minQuantity})
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-4 text-sm text-gray-600">{item.location}</td>
                      <td className="p-4 text-gray-500">{item.quantity} {item.unit}</td>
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
                        ) : getExpiryStatus(item.expiryDate) ? (
                          <div>
                            <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${getExpiryStatus(item.expiryDate)?.color}`}>
                              {getExpiryStatus(item.expiryDate)?.label}
                            </span>
                            {item.expiryDate && <p className="text-xs text-gray-500 mt-1">{item.expiryDate}</p>}
                          </div>
                        ) : (
                          <span className="text-gray-400 text-xs">-</span>
                        )}
                      </td>
                      <td className="p-4">
                        {item.expiryDates && item.expiryDates.length > 0 ? (
                          <div className="w-24 px-2 py-1 bg-gray-100 text-gray-500 border border-gray-200 rounded text-center">
                            {item.quantity}
                          </div>
                        ) : currentUser.role !== 'viewer' ? (
                          <input 
                            type="number" 
                            min="0"
                            value={quantities[item.id] !== undefined ? quantities[item.id] : item.quantity}
                            onChange={(e) => handleQuantityChange(item.id, e.target.value)}
                            className="w-24 px-2 py-1 border border-gray-300 rounded focus:ring-2 focus:ring-blue-500"
                          />
                        ) : (
                          <span className="text-gray-500 font-medium">{item.quantity}</span>
                        )}
                      </td>
                      <td className="p-4">
                        {currentUser.role !== 'viewer' ? (
                          <input 
                            type="text" 
                            placeholder="ระบุหมายเหตุ..."
                            value={notes[item.id] || ''}
                            onChange={(e) => handleNoteChange(item.id, e.target.value)}
                            className="w-full px-2 py-1 border border-gray-300 rounded focus:ring-2 focus:ring-blue-500 text-sm"
                          />
                        ) : (
                           <span className="text-gray-400 text-sm">-</span>
                        )}
                      </td>
                      <td className="p-4 text-right">
                        <div className="flex justify-end gap-2">
                           {currentUser.role !== 'viewer' && (
                              <>
                                <button 
                                  onClick={() => openEditModal(item)}
                                  className="p-1.5 text-gray-600 hover:bg-gray-100 rounded-md transition-colors"
                                  title="แก้ไขรายการ"
                                >
                                  <Edit2 size={16} />
                                </button>
                                <button 
                                  onClick={() => handleCheckItem(item)}
                                  className="px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors text-sm font-medium flex items-center gap-1"
                                >
                                  <CheckSquare size={16} /> บันทึก
                                </button>
                              </>
                           )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </React.Fragment>
            );
          })
        )}
      </tbody>
        </table>
      </div>

      {/* Mobile Card View (Unchecked items only) */}
      <div className="md:hidden flex flex-col space-y-4">
        {uncheckedItems.length === 0 ? (
          <div className="p-12 text-center text-green-600 bg-white rounded-2xl border border-dashed border-green-200">
            <div className="bg-green-100 w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4">
              <CheckSquare size={32} />
            </div>
            <p className="font-black text-lg text-green-800">ยินดีด้วย!</p>
            <p className="text-sm text-green-600 font-medium">คุณตรวจเช็คครบทุกรายการในเวรนี้แล้ว</p>
          </div>
        ) : (
          (Object.entries(groupedItems) as [string, Item[]][]).map(([category, categoryItems]) => (
            <div key={category} className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="bg-gray-50 px-4 py-2 border-b border-gray-100">
                <span className="text-[10px] font-black text-blue-600 uppercase tracking-widest">หมวดหมู่: {category}</span>
              </div>
              <div className="divide-y divide-gray-50">
                {categoryItems.map((item) => {
                  const status = getExpiryStatus(item.expiryDate);
                  const isLow = item.minQuantity !== undefined && item.quantity <= item.minQuantity;
                  
                  return (
                    <div key={item.id} className="p-4 space-y-4">
                      <div className="flex justify-between items-start gap-3">
                        <div className="min-w-0 flex-1">
                          <h4 className="font-black text-gray-900 leading-tight uppercase truncate">{item.name}</h4>
                          <div className="flex flex-wrap gap-1.5 mt-1">
                            <span className="text-[10px] font-bold text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded flex items-center gap-1">
                              📍 {item.location || 'ไม่ระบุที่เก็บ'}
                            </span>
                            {isLow && (
                              <span className="text-[10px] font-black text-red-600 bg-red-50 px-1.5 py-0.5 rounded flex items-center gap-1 border border-red-100">
                                <AlertTriangle size={10} /> ใกล้หมด
                              </span>
                            )}
                          </div>
                        </div>
                        {currentUser.role !== 'viewer' && isAdmin && (
                          <button onClick={() => openEditModal(item)} className="p-2 text-gray-400 hover:text-gray-600 active:scale-90 transition-all">
                            <Edit2 size={16} />
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div className="bg-blue-50/50 p-2.5 rounded-xl border border-blue-100/50">
                          <span className="text-[9px] font-black text-blue-400 uppercase tracking-widest block mb-1">ยอดทางบัญชี</span>
                          <span className="text-lg font-black text-blue-700">{item.quantity} <span className="text-xs font-normal text-blue-500">{item.unit}</span></span>
                        </div>
                        <div className="bg-purple-50/50 p-2.5 rounded-xl border border-purple-100/50">
                          <span className="text-[9px] font-black text-purple-400 uppercase tracking-widest block mb-1">วันหมดอายุ</span>
                          <div className="flex items-center gap-1.5">
                            {status ? (
                              <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${status.color}`}>
                                {status.label}
                              </span>
                            ) : (
                              <span className="text-xs font-bold text-gray-600">{item.expiryDate || '-'}</span>
                            )}
                          </div>
                        </div>
                      </div>

                      {currentUser.role !== 'viewer' ? (
                        <div className="space-y-3 pt-1">
                          <div className="flex items-center gap-2">
                             <div className="flex-1 relative">
                                <input
                                  type="number"
                                  placeholder="นับได้จริง..."
                                  value={quantities[item.id] || ''}
                                  onChange={(e) => handleQuantityChange(item.id, e.target.value)}
                                  className={`w-full pl-4 pr-10 py-3 rounded-2xl border-2 transition-all font-bold outline-none ${
                                    quantities[item.id] !== undefined 
                                      ? 'border-blue-500 bg-blue-50/30' 
                                      : 'border-gray-100 bg-gray-50 focus:border-blue-400'
                                  }`}
                                />
                                <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold text-gray-400">{item.unit}</span>
                             </div>
                          </div>
                          <input
                            type="text"
                            placeholder="หมายเหตุ (ถ้ามี)..."
                            value={notes[item.id] || ''}
                            onChange={(e) => handleNoteChange(item.id, e.target.value)}
                            className="w-full px-4 py-2 text-sm bg-gray-50 border border-gray-100 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
                          />
                          <button
                            onClick={() => handleCheckItem(item)}
                            disabled={quantities[item.id] === undefined}
                            className={`w-full py-3.5 rounded-2xl font-black text-sm shadow-lg transition-all active:scale-95 ${
                              quantities[item.id] !== undefined
                                ? 'bg-gradient-to-r from-blue-600 to-indigo-700 text-white shadow-blue-200'
                                : 'bg-gray-100 text-gray-400 shadow-none'
                            }`}
                          >
                            บันทึกรายการนี้
                          </button>
                        </div>
                      ) : (
                        <div className="p-3 bg-gray-50 rounded-xl text-center text-xs font-bold text-gray-400 border border-dashed border-gray-200">
                          โหมดผู้ดูข้อมูล: ไม่สามารถกรอกจำนวนได้
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>
      </div>

      {/* Edit Modal */}
      {isEditModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md overflow-hidden">
            <div className="p-6 border-b border-gray-100 flex justify-between items-center">
              <h3 className="text-lg font-semibold">แก้ไขรายการ</h3>
              <button onClick={() => setIsEditModalOpen(false)} className="text-gray-400 hover:text-gray-600">
                <X size={20} />
              </button>
            </div>
            <form onSubmit={handleSaveItem} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">ชื่อรายการ *</label>
                <input required type="text" value={formData.name} onChange={e => setFormData({...formData, name: e.target.value})} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500" />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">จำนวน *</label>
                  <input required type="number" min="0" value={formData.quantity} readOnly={formData.checkFrequency === 'SetSterile'} onChange={e => setFormData({...formData, quantity: Number(e.target.value)})} className={`w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 ${formData.checkFrequency === 'SetSterile' ? 'bg-gray-100 text-gray-500' : ''}`} />
                  {formData.checkFrequency === 'SetSterile' && <p className="text-xs text-gray-400 mt-1">คำนวณจากยอดรวมแต่ละ Lot</p>}
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">หน่วย *</label>
                  <input required type="text" value={formData.unit} onChange={e => setFormData({...formData, unit: e.target.value})} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500" />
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
                  <input required type="text" value={formData.location} onChange={e => setFormData({...formData, location: e.target.value})} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500" />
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
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">ราคาต่อหน่วย (บาท)</label>
                  <input type="number" min="0" step="0.01" value={formData.unitPrice || ''} onChange={e => setFormData({...formData, unitPrice: Number(e.target.value)})} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500" placeholder="0.00" />
                </div>
              </div>
              
              {formData.checkFrequency === 'SetSterile' ? (
                <div className="border border-gray-200 rounded-xl p-4 bg-gray-50/50 space-y-3">
                  <div className="flex justify-between items-center mb-2">
                    <label className="block text-sm font-medium text-gray-800">วันหมดอายุแต่ละ Lot (Set sterile)</label>
                    <button 
                      type="button" 
                      onClick={() => {
                        setFormData({...formData, expiryDates: [...(formData.expiryDates || []), { id: generateId(), date: '', quantity: 1 }]});
                      }}
                      className="text-xs flex items-center gap-1 bg-white border border-gray-300 px-2 py-1 rounded-md hover:bg-gray-50 text-blue-600 font-medium"
                    >
                      <Plus size={14} /> เพิ่ม Lot
                    </button>
                  </div>
                  {(!formData.expiryDates || formData.expiryDates.length === 0) && (
                    <p className="text-sm text-gray-500 text-center py-2 bg-white rounded border border-dashed border-gray-300">ยังไม่มีข้อมูล Lot กรุณาเพิ่ม Lot</p>
                  )}
                  {formData.expiryDates?.map((lot, idx) => (
                    <div key={lot.id} className="flex items-center gap-2 bg-white p-2 border border-gray-200 rounded-lg shadow-sm">
                      <div className="flex-1">
                        <input 
                          type="date" 
                          value={lot.date} 
                          onChange={(e) => {
                            const newDates = [...(formData.expiryDates || [])];
                            newDates[idx].date = e.target.value;
                            setFormData({...formData, expiryDates: newDates});
                          }}
                          className="w-full px-2 py-1.5 text-sm border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500" 
                        />
                      </div>
                      <div className="w-24">
                        <input 
                          type="number" 
                          min="1"
                          value={lot.quantity} 
                          onChange={(e) => {
                            const newDates = [...(formData.expiryDates || [])];
                            newDates[idx].quantity = Number(e.target.value);
                            const totalQty = newDates.reduce((sum, item) => sum + item.quantity, 0);
                            setFormData({...formData, expiryDates: newDates, quantity: totalQty});
                          }}
                          className="w-full px-2 py-1.5 text-sm border border-gray-300 rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                          title="จำนวน"
                        />
                      </div>
                      <button 
                        type="button" 
                        onClick={() => {
                          const newDates = (formData.expiryDates || []).filter(d => d.id !== lot.id);
                          const totalQty = newDates.reduce((sum, item) => sum + item.quantity, 0);
                          setFormData({...formData, expiryDates: newDates, quantity: totalQty});
                        }}
                        className="p-1.5 text-red-500 hover:bg-red-50 rounded bg-red-50/50"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">วันหมดอายุ</label>
                    <input type="date" value={formData.expiryDate || ''} onChange={e => setFormData({...formData, expiryDate: e.target.value})} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500" />
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-3 pt-4">
                <button type="button" onClick={() => setIsEditModalOpen(false)} className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg transition-colors">ยกเลิก</button>
                <button type="submit" className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors">บันทึก</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
