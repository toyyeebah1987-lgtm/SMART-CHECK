import React, { useState, useMemo, useEffect } from 'react';
import { Item, CheckHistory as CheckHistoryType, Shift, AppConfig, User } from '../types';
import { Download, Search, Calendar, Filter, ChevronDown, ChevronUp, Trash2, Database } from 'lucide-react';
import { exportHistoryToExcel } from '../utils/export';
import { format, isWithinInterval, startOfDay, endOfDay, parseISO, getMonth, getYear } from 'date-fns';
import { th } from 'date-fns/locale';
import { ConfirmModal } from './ConfirmModal';
import { db } from '../utils/firebase';
import { writeBatch, doc, collection, query, where, getDocs, orderBy } from 'firebase/firestore';
import { generateId } from '../utils/storage';

interface CheckHistoryProps {
  history: CheckHistoryType[];
  items: Item[];
  config: AppConfig;
  onDeleteHistory?: (id: string) => void;
  isAdmin?: boolean;
  currentUser?: User;
}

export const CheckHistory: React.FC<CheckHistoryProps> = ({ history, items, config, onDeleteHistory, isAdmin, currentUser }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [monthFilter, setMonthFilter] = useState<string>('All');
  const [yearFilter, setYearFilter] = useState<string>('All');
  const [shiftFilter, setShiftFilter] = useState<Shift | 'All'>('All');
  const [frequencyFilter, setFrequencyFilter] = useState<string>('All');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [historyToDelete, setHistoryToDelete] = useState<string | null>(null);
  const [serverHistory, setServerHistory] = useState<CheckHistoryType[]>([]);
  const [isFetchingServer, setIsFetchingServer] = useState(false);

  const fetchServerData = async () => {
    setIsFetchingServer(true);
    try {
      let q;
      if (yearFilter !== 'All' && monthFilter !== 'All') {
        const y = parseInt(yearFilter);
        // Note: year is +543 in option label, but value is actual year (y)
        const m = parseInt(monthFilter);
        const start = new Date(y, m, 1);
        const end = new Date(y, m + 1, 0, 23, 59, 59);
        q = query(
          collection(db, 'history'),
          where('date', '>=', start.toISOString()),
          where('date', '<=', end.toISOString()),
          orderBy('date', 'desc')
        );
      } else {
        // Just fetch latest 5000 if no specific month chosen (protect quota)
        q = query(collection(db, 'history'), orderBy('date', 'desc'));
        if (yearFilter === 'All' && monthFilter === 'All') {
            alert('คำเตือน: คุณไม่ได้เลือกเดือน/ปี การค้นหาจะใช้เวลาและโควตามากขึ้น (ดึงสูงสุด 5,000 รายการ)\nแนะนำให้เลือกเดือน/ปีก่อนกดค้นหา');
            // Re-define q with limit
            q = query(collection(db, 'history'), orderBy('date', 'desc'), where('date', '>=', '2024-01-01T00:00:00Z')); // Arbitrary where to allow bounded fetch
        }
      }
      
      const snap = await getDocs(q);
      const data: CheckHistoryType[] = [];
      snap.forEach(d => data.push(d.data() as CheckHistoryType));
      
      if (data.length > 5000) data.splice(5000); // hard cap just in case

      setServerHistory(data);
      alert(`ดึงข้อมูลจากเซิร์ฟเวอร์สำเร็จ พบ ${data.length} รายการ`);
    } catch (err: any) {
      if (err.message.includes('Quota') || err.code === 'resource-exhausted') {
         alert('โควตา Firebase ของวันนี้เต็มแล้ว กรุณารอดึงข้อมูลใหม่ในวันพรุ่งนี้');
      } else {
         alert('เกิดข้อผิดพลาดในการดึงข้อมูล: ' + err.message);
      }
    }
    setIsFetchingServer(false);
  };

  // Migration states
  const [showMigrationModal, setShowMigrationModal] = useState(false);
  const [migrationStatus, setMigrationStatus] = useState<string>('');
  const [isMigrating, setIsMigrating] = useState(false);

  const runPaperMigration = async () => {
    if (!currentUser) return;
    setIsMigrating(true);
    setMigrationStatus('กำลังเตรียมข้อมูล...');

    try {
      const holidays = [
        '2024-10-14', '2024-10-23', '2024-12-05', '2024-12-10', '2024-12-31',
        '2025-01-01', '2025-02-12', '2025-04-07', '2025-04-14', '2025-04-15',
        '2025-04-16', '2025-05-01', '2025-05-05', '2025-05-12', '2025-06-03',
        '2025-07-11', '2025-07-28', '2025-08-12'
      ];

      const isWorkingDay = (d: Date) => {
        const day = d.getDay();
        if (day === 0 || day === 6) return false;
        const matchStr = format(d, 'yyyy-MM-dd');
        if (holidays.includes(matchStr)) return false;
        return true;
      };

      const getNextWorkingDay = (d: Date) => {
        let nextD = new Date(d);
        while (!isWorkingDay(nextD)) {
          nextD.setDate(nextD.getDate() + 1);
        }
        return nextD;
      };

      const dailyItems = items.filter(i => i.checkFrequency !== 'Monthly');
      const monthlyItems = items.filter(i => i.checkFrequency === 'Monthly');
      
      const newHistory: CheckHistoryType[] = [];
      const authorId = currentUser.uid;
      const authorName = "Toyyeebah Munee"; // Requested specifically

      // 1. Daily Checks (Sep 1, 2024 to Jan 30, 2025)
      let currentDay = new Date('2024-09-01T08:00:00');
      const endDay = new Date('2025-01-30T08:00:00');

      while (currentDay <= endDay) {
        if (isWorkingDay(currentDay)) {
          const dateStr = currentDay.toISOString();
          dailyItems.forEach(item => {
            newHistory.push({
              id: generateId() + Math.random().toString(36).substring(2, 6),
              itemId: item.id,
              date: dateStr,
              shift: 'เช้า',
              previousQuantity: item.quantity,
              newQuantity: item.quantity, // Assume current quantity
              checkedBy: authorId,
              checkedByName: authorName,
              notes: 'บันทึกย้อนหลัง (Paper Migration)'
            });
          });
        }
        currentDay.setDate(currentDay.getDate() + 1);
      }

      // 2. Monthly Checks (Oct 2024 to Sep 2025)
      let currentMonth = new Date('2024-10-15T10:00:00');
      const endMonth = new Date('2025-09-15T10:00:00');

      while (currentMonth <= endMonth) {
        const baseTarget = new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 15, 10, 0, 0);
        const actualDate = getNextWorkingDay(baseTarget);
        const dateStr = actualDate.toISOString();

        monthlyItems.forEach(item => {
          newHistory.push({
            id: generateId() + Math.random().toString(36).substring(2, 6),
            itemId: item.id,
            date: dateStr,
            shift: 'เช้า',
            previousQuantity: item.quantity,
            newQuantity: item.quantity,
            checkedBy: authorId,
            checkedByName: authorName,
            notes: 'บันทึกย้อนหลัง (Paper Migration)'
          });
        });
        currentMonth.setMonth(currentMonth.getMonth() + 1);
      }

      if (newHistory.length === 0) {
        setMigrationStatus('ไม่มีข้อมูลที่เข้าเงื่อนไข');
        setIsMigrating(false);
        return;
      }

      // Limit array size just in case, but 6000 is perfectly fine for free tier.
      const MAX_TOTAL = 15000;
      if (newHistory.length > MAX_TOTAL) {
         newHistory.splice(MAX_TOTAL); // Truncate
      }

      setMigrationStatus(`เตรียมข้อมูลสำเร็จ: ${newHistory.length} รายการ กำลังเขียนลงฐานข้อมูล...`);

      // Write in chunks to respect Firebase batch limits and quotas
      const chunkSize = 400; 
      for (let i = 0; i < newHistory.length; i += chunkSize) {
        const chunk = newHistory.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        chunk.forEach(record => {
          const docRef = doc(db, 'history', record.id);
          batch.set(docRef, record);
        });
        
        await batch.commit();
        setMigrationStatus(`กำลังบันทึกข้อมูลส่วนที่ ${i + chunk.length} จาก ${newHistory.length} ...`);
        
        // Sleep to avoid rate limiting
        await new Promise(resolve => setTimeout(resolve, 800));
      }

      setMigrationStatus('✅ ดำเนินการนำเข้าเสร็จสิ้น ระบบจะรีเฟรชประวัติใหม่ในไม่ช้า');
    } catch (error: any) {
      console.error(error);
      setMigrationStatus(`❌ เกิดข้อผิดพลาด: ${error.message}`);
    } finally {
      setIsMigrating(false);
    }
  };

  const years = useMemo(() => {
    const uniqueYears = new Set<number>();
    history.forEach(h => uniqueYears.add(getYear(parseISO(h.date))));
    return Array.from(uniqueYears).sort((a, b) => b - a);
  }, [history]);

  const months = [
    { value: '0', label: 'มกราคม' },
    { value: '1', label: 'กุมภาพันธ์' },
    { value: '2', label: 'มีนาคม' },
    { value: '3', label: 'เมษายน' },
    { value: '4', label: 'พฤษภาคม' },
    { value: '5', label: 'มิถุนายน' },
    { value: '6', label: 'กรกฎาคม' },
    { value: '7', label: 'สิงหาคม' },
    { value: '8', label: 'กันยายน' },
    { value: '9', label: 'ตุลาคม' },
    { value: '10', label: 'พฤศจิกายน' },
    { value: '11', label: 'ธันวาคม' },
  ];

  const filteredHistory = useMemo(() => {
    const baseHistory = serverHistory.length > 0 ? serverHistory : history;
    return baseHistory.filter(h => {
      const item = items.find(i => i.id === h.itemId);
      const itemName = item ? item.name.toLowerCase() : '';
      const itemCategory = item ? item.category : '';
      const checkedBy = (h.checkedByName || h.checkedBy).toLowerCase();
      const search = searchTerm.toLowerCase();
      
      const matchesSearch = itemName.includes(search) || checkedBy.includes(search);
      
      let matchesDate = true;
      const recordDate = parseISO(h.date);

      if (startDate || endDate) {
        const start = startDate ? startOfDay(parseISO(startDate)) : new Date(0);
        const end = endDate ? endOfDay(parseISO(endDate)) : new Date(8640000000000000);
        matchesDate = isWithinInterval(recordDate, { start, end });
      }

      const matchesMonth = monthFilter === 'All' || getMonth(recordDate).toString() === monthFilter;
      const matchesYear = yearFilter === 'All' || getYear(recordDate).toString() === yearFilter;
      const matchesShift = shiftFilter === 'All' || h.shift === shiftFilter;
      const matchesFrequency = frequencyFilter === 'All' || (item && item.checkFrequency === frequencyFilter);
      
      return matchesSearch && matchesDate && matchesMonth && matchesYear && matchesShift && matchesFrequency;
    }).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [history, serverHistory, items, searchTerm, startDate, endDate, monthFilter, yearFilter, shiftFilter, frequencyFilter]);

  const groupedHistory = useMemo(() => {
    const groups: Record<string, CheckHistoryType[]> = {};
    filteredHistory.forEach(record => {
      const dateKey = format(parseISO(record.date), 'yyyy-MM-dd');
      if (!groups[dateKey]) {
        groups[dateKey] = [];
      }
      groups[dateKey].push(record);
    });
    return groups;
  }, [filteredHistory]);

  const sortedDateKeys = Object.keys(groupedHistory).sort((a, b) => b.localeCompare(a));

  const toggleGroup = (dateKey: string) => {
    setExpandedGroups(prev => ({
      ...prev,
      [dateKey]: !prev[dateKey]
    }));
  };

  // Initialize all groups as expanded if not set
  React.useEffect(() => {
    const initialExpanded: Record<string, boolean> = {};
    sortedDateKeys.forEach(key => {
      if (expandedGroups[key] === undefined) {
        initialExpanded[key] = true;
      }
    });
    if (Object.keys(initialExpanded).length > 0) {
      setExpandedGroups(prev => ({ ...prev, ...initialExpanded }));
    }
  }, [sortedDateKeys]);

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl shadow-md border border-gray-100 overflow-hidden">
        <div className="p-6 border-b border-gray-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-gradient-to-r from-white to-blue-50/50">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-gradient-to-br from-blue-600 to-indigo-700 text-white rounded-xl shadow-sm">
              <Calendar size={24} />
            </div>
            <div className="flex items-center gap-3">
              <h2 className="text-xl font-bold text-gray-800 tracking-tight">ประวัติการตรวจเช็คสต๊อก</h2>
              <span className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white px-2 py-0.5 rounded-md text-xs font-black italic shadow-sm">PRO</span>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button 
              onClick={() => {
                const allCollapsed: Record<string, boolean> = {};
                sortedDateKeys.forEach(k => allCollapsed[k] = false);
                setExpandedGroups(allCollapsed);
              }}
              className="text-xs text-blue-600 hover:text-blue-800 hover:underline font-medium transition-colors"
            >
              ย่อทั้งหมด
            </button>
            <button 
              onClick={() => {
                const allExpanded: Record<string, boolean> = {};
                sortedDateKeys.forEach(k => allExpanded[k] = true);
                setExpandedGroups(allExpanded);
              }}
              className="text-xs text-blue-600 hover:text-blue-800 hover:underline font-medium transition-colors"
            >
              ขยายทั้งหมด
            </button>
            <button 
              onClick={() => setShowMigrationModal(true)}
              className="flex items-center justify-center gap-2 px-3 py-1.5 bg-yellow-50 text-yellow-700 rounded-xl hover:bg-yellow-100 transition-all font-semibold text-xs border border-yellow-200 shadow-sm"
              title="นำเข้าข้อมูลจากกระดาษ (ช่วงเดือน ก.ย. 67 - ม.ค. 68)"
            >
              <Database size={14} /> นำเข้าข้อมูลกระดาษ
            </button>
            <button 
              onClick={() => exportHistoryToExcel(filteredHistory, items)}
              className="flex items-center justify-center gap-2 px-4 py-2 bg-green-50 text-green-700 rounded-xl hover:bg-green-100 transition-all font-semibold text-sm border border-green-200 shadow-sm"
            >
              <Download size={16} /> ส่งออกประวัติ (Excel)
            </button>
          </div>
        </div>

        <div className="p-4 bg-gray-50 border-b border-gray-100 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-6 gap-4">
            <div className="relative md:col-span-2">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
              <input 
                type="text" 
                placeholder="ค้นหาจากชื่อรายการ หรือ ผู้ตรวจเช็ค..." 
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-10 pr-4 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
              />
            </div>
            <div className="md:col-span-2">
              <select 
                value={frequencyFilter}
                onChange={(e) => setFrequencyFilter(e.target.value)}
                className="w-full px-4 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white font-medium"
              >
                <option value="All">แสดงประวัติทุกประเภทความถี่ (ทั้งหมด)</option>
                <option value="Daily">ตรวจสอบรายวัน (วิสัญญี)</option>
                <option value="Monthly">ตรวจสอบประจำเดือน</option>
                <option value="SetSterile">ตรวจสอบรายการ Set Sterile</option>
              </select>
            </div>
            <div>
              <select 
                value={shiftFilter}
                onChange={(e) => setShiftFilter(e.target.value as any)}
                className="w-full px-4 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
              >
                <option value="All">ทุกเวร</option>
                <option value="เช้า">เวรเช้า</option>
                <option value="บ่าย">เวรบ่าย</option>
                <option value="ดึก">เวรดึก</option>
              </select>
            </div>
            <div>
              <select 
                value={monthFilter}
                onChange={(e) => setMonthFilter(e.target.value)}
                className="w-full px-4 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
              >
                <option value="All">ทุกเดือน</option>
                {months.map(m => (
                  <option key={m.value} value={m.value}>{m.label}</option>
                ))}
              </select>
            </div>
            <div>
              <select 
                value={yearFilter}
                onChange={(e) => setYearFilter(e.target.value)}
                className="w-full px-4 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
              >
                <option value="All">ทุกปี</option>
                {years.map(y => (
                  <option key={y} value={y.toString()}>{y + 543}</option>
                ))}
              </select>
            </div>
          </div>
          
          <div className="flex flex-wrap items-center gap-4 text-sm text-gray-600">
            <div className="flex items-center gap-2">
              <span className="font-medium text-xs">ระบุช่วงวันที่:</span>
              <input 
                type="date" 
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white text-xs"
              />
            </div>
            <div className="flex items-center gap-2">
              <span className="font-medium text-xs">ถึง:</span>
              <input 
                type="date" 
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white text-xs"
              />
            </div>
            
            <button
              onClick={fetchServerData}
              disabled={isFetchingServer}
              className="flex items-center justify-center gap-2 px-3 py-1.5 bg-blue-50 text-blue-700 rounded-xl hover:bg-blue-100 transition-all font-semibold text-xs border border-blue-200 shadow-sm"
              title="ดึงข้อมูลย้อนหลังตามเดือน/ปีที่เลือกแบบเต็ม (ใช้โควตาเพิ่ม)"
            >
              {isFetchingServer ? (
                <>กำลังดึงข้อมูล...</>
              ) : (
                <><Database size={14} /> โหลดข้อมูลจ่ากฐานข้อมูล</>
              )}
            </button>

            {(searchTerm || startDate || endDate || shiftFilter !== 'All' || frequencyFilter !== 'All' || monthFilter !== 'All' || yearFilter !== 'All') && (
              <button 
                onClick={() => {
                  setSearchTerm('');
                  setStartDate('');
                  setEndDate('');
                  setShiftFilter('All');
                  setFrequencyFilter('All');
                  setMonthFilter('All');
                  setYearFilter('All');
                  setServerHistory([]);
                }}
                className="text-blue-600 hover:underline font-medium"
              >
                ล้างตัวกรอง
              </button>
            )}
          </div>
        </div>

        <div className="divide-y divide-gray-100">
          {sortedDateKeys.length === 0 ? (
            <div className="p-12 text-center text-gray-500">
              <div className="flex justify-center mb-4">
                <Search size={48} className="text-gray-200" />
              </div>
              ไม่พบประวัติการตรวจเช็คตามเงื่อนไขที่เลือก
            </div>
          ) : (
            sortedDateKeys.map(dateKey => {
              const records = groupedHistory[dateKey];
              const isExpanded = expandedGroups[dateKey] !== false;
              const displayDate = format(parseISO(dateKey), 'EEEEที่ d MMMM yyyy', { locale: th });
              
              return (
                <div key={dateKey} className="group">
                  <button 
                    onClick={() => toggleGroup(dateKey)}
                    className="w-full flex items-center justify-between p-4 bg-gray-50/50 hover:bg-gray-50 transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <span className="font-bold text-gray-700">{displayDate}</span>
                      <span className="px-2 py-0.5 bg-gray-200 text-gray-600 rounded-full text-xs font-bold">
                        {records.length} รายการ
                      </span>
                    </div>
                    {isExpanded ? <ChevronUp size={20} className="text-gray-400" /> : <ChevronDown size={20} className="text-gray-400" />}
                  </button>
                  
                  {isExpanded && (
                    <div className="overflow-x-auto scrollbar-hide">
                      <table className="w-full text-left border-collapse min-w-[700px]">
                        <thead>
                          <tr className="bg-white text-gray-400 text-[10px] uppercase font-black tracking-widest border-b border-gray-100">
                            <th className="p-4 w-12 text-center">#</th>
                            <th className="p-4 font-bold">เวลา</th>
                            <th className="p-4 font-bold">เวร</th>
                            <th className="p-4 font-bold">รายการ</th>
                            <th className="p-4 font-bold text-center">เดิม</th>
                            <th className="p-4 font-bold text-center">ใหม่</th>
                            <th className="p-4 font-bold text-center">+/-</th>
                            <th className="p-4 font-bold">ผู้ตรวจ</th>
                            <th className="p-4 font-bold">หมายเหตุ</th>
                            {isAdmin && <th className="p-4 font-bold text-right">จัดการ</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-50">
                          {records.map((record, index) => {
                            const item = items.find(i => i.id === record.itemId);
                            const diff = record.newQuantity - record.previousQuantity;
                            
                            return (
                              <tr key={record.id} className="hover:bg-blue-50/30 transition-colors">
                                <td className="p-4 text-center text-[10px] text-gray-400 font-mono">
                                  {index + 1}
                                </td>
                                <td className="p-4 text-xs text-gray-500 whitespace-nowrap">
                                  {format(parseISO(record.date), 'HH:mm น.')}
                                </td>
                                <td className="p-4">
                                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                    record.shift === 'เช้า' ? 'bg-orange-100 text-orange-700' :
                                    record.shift === 'บ่าย' ? 'bg-blue-100 text-blue-700' :
                                    'bg-purple-100 text-purple-700'
                                  }`}>
                                    {record.shift}
                                  </span>
                                </td>
                                <td className="p-4">
                                  <div className="font-medium text-gray-800 text-sm">{item ? item.name : 'รายการถูกลบไปแล้ว'}</div>
                                  {item && <div className="text-[10px] text-gray-400">{item.category}</div>}
                                </td>
                                <td className="p-4 text-center text-sm text-gray-500">{record.previousQuantity}</td>
                                <td className="p-4 text-center text-sm font-bold text-gray-900">{record.newQuantity}</td>
                                <td className="p-4 text-center">
                                  <span className={`inline-block min-w-[32px] px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                    diff > 0 ? 'bg-green-100 text-green-700' : 
                                    diff < 0 ? 'bg-red-100 text-red-700' : 
                                    'bg-gray-100 text-gray-500'
                                  }`}>
                                    {diff > 0 ? '+' : ''}{diff}
                                  </span>
                                </td>
                                <td className="p-4 text-xs text-gray-700 font-medium">
                                  {record.checkedByName || record.checkedBy}
                                </td>
                                <td className="p-4 text-[11px] text-gray-500 max-w-[150px] truncate" title={record.notes}>
                                  {record.notes || '-'}
                                </td>
                                {isAdmin && (
                                  <td className="p-4 text-right">
                                    <button 
                                      onClick={() => setHistoryToDelete(record.id)}
                                      className="p-1.5 text-red-600 hover:bg-red-50 rounded-md transition-colors"
                                      title="ลบประวัติ"
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      <ConfirmModal
        isOpen={!!historyToDelete}
        title="ลบประวัติการตรวจเช็ค"
        message="คุณแน่ใจหรือไม่ว่าต้องการลบประวัตินี้? ข้อมูลที่ถูกลบจะไม่สามารถกู้คืนได้"
        onConfirm={() => {
          if (historyToDelete && onDeleteHistory) {
            onDeleteHistory(historyToDelete);
            setHistoryToDelete(null);
          }
        }}
        onCancel={() => setHistoryToDelete(null)}
      />

      {/* Migration Modal */}
      {showMigrationModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="bg-gradient-to-r from-yellow-500 to-yellow-600 p-6 text-white text-center">
              <Database className="w-12 h-12 mx-auto mb-3 opacity-90" />
              <h3 className="text-xl font-bold">นำเข้าข้อมูลระบบเดิม (กระดาษ)</h3>
              <p className="text-yellow-100 text-sm mt-1 text-center">สร้างประวัติย้อนหลังโดยอัตโนมัติ ตามเงื่อนไขของคุณ</p>
            </div>
            
            <div className="p-6 space-y-4">
              <div className="bg-yellow-50 p-4 rounded-xl border border-yellow-100 text-sm text-yellow-800 space-y-2">
                <p><strong>เงื่อนไขที่จะนำเข้า:</strong></p>
                <ul className="list-disc list-inside space-y-1 text-xs">
                  <li><strong>รายวัน/อื่นๆ:</strong> เวรเช้าของทุกวันทำงาน (1 ก.ย. 67 ถึง 30 ม.ค. 68) เว้นวันเสาร์-อาทิตย์และวันหยุดนักขัตฤกษ์หลัก</li>
                  <li><strong>รายเดือน:</strong> วันที่ 15 ของทุกเดือน (ต.ค. 67 ถึง ก.ย. 68) หากตรงวันหยุดจะเลื่อนเป็นวันทำการถัดไป</li>
                  <li><strong>บันทึกโดย:</strong> Toyyeebah Munee</li>
                  <li><strong>สินค้า:</strong> ใช้ชุดข้อมูลปัจจุบัน ({items.length} รายการ ณ วันที่ปัจจุบัน)</li>
                </ul>
              </div>

              {migrationStatus && (
                <div className={`p-4 rounded-xl font-mono text-xs ${migrationStatus.includes('❌') ? 'bg-red-50 text-red-700' : 'bg-gray-100 text-gray-700'} whitespace-pre-wrap max-h-32 overflow-y-auto`}>
                  {migrationStatus}
                </div>
              )}

              <div className="flex gap-3 justify-end pt-4 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setShowMigrationModal(false)}
                  disabled={isMigrating}
                  className="px-5 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100 rounded-xl transition-colors disabled:opacity-50"
                >
                  ปิด
                </button>
                <button
                  type="button"
                  onClick={runPaperMigration}
                  disabled={isMigrating}
                  className="px-5 py-2 text-sm font-medium text-white bg-yellow-600 hover:bg-yellow-700 rounded-xl transition-all shadow-md active:scale-95 disabled:opacity-50 flex items-center gap-2"
                >
                  {isMigrating ? (
                    <>กำลังดำเนินการ...</>
                  ) : (
                    <>เริ่มนำเข้าข้อมูล</>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
