import React, { useState } from 'react';
import { AppConfig } from '../types';
import { db, handleFirestoreError, OperationType } from '../utils/firebase';
import { doc, setDoc } from 'firebase/firestore';
import { Plus, Trash2, Save, Settings as SettingsIcon } from 'lucide-react';

interface SettingsProps {
  config: AppConfig;
}

export function Settings({ config }: SettingsProps) {
  const [categories, setCategories] = useState<string[]>(config.categories);
  const [newCategory, setNewCategory] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const [notification, setNotification] = useState<{success: boolean, message: string} | null>(null);

  const showNotification = (success: boolean, message: string) => {
    setNotification({ success, message });
    setTimeout(() => setNotification(null), 3000);
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await setDoc(doc(db, 'config', 'app'), {
        categories
      });
      showNotification(true, 'บันทึกการตั้งค่าเรียบร้อยแล้ว');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, 'config/app');
      showNotification(false, 'เกิดข้อผิดพลาดในการบันทึก');
    } finally {
      setIsSaving(false);
    }
  };

  const addCategory = () => {
    if (newCategory.trim() && !categories.includes(newCategory.trim())) {
      setCategories([...categories, newCategory.trim()]);
      setNewCategory('');
    }
  };

  const removeCategory = (cat: string) => {
    setCategories(categories.filter(c => c !== cat));
  };

  return (
    <div className="space-y-8 relative">
      {notification && (
        <div className={`fixed top-4 right-4 z-50 p-4 rounded-lg shadow-lg text-white font-medium animate-in slide-in-from-top-4 ${notification.success ? 'bg-green-600' : 'bg-red-600'}`}>
          {notification.message}
        </div>
      )}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between bg-white p-4 sm:p-6 rounded-2xl shadow-md border border-gray-100 bg-gradient-to-r from-white to-blue-50/50 gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2 sm:p-2.5 bg-gradient-to-br from-blue-600 to-indigo-700 text-white rounded-xl shadow-sm shrink-0">
            <SettingsIcon size={20} />
          </div>
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight leading-tight uppercase">ตั้งค่าระบบ</h2>
            <p className="text-[10px] sm:text-xs font-medium text-gray-500 mt-0.5">กำหนดค่าพื้นฐานการใช้งาน</p>
          </div>
        </div>
        <button
          onClick={handleSave}
          disabled={isSaving}
          className="w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-700 text-white rounded-xl hover:shadow-lg transition-all font-bold shadow-md active:scale-95 disabled:opacity-50"
        >
          <Save size={18} />
          {isSaving ? 'กำลังบันทึก...' : 'บันทึกการตั้งค่า'}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
        {/* Categories Management */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
          <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
            จัดการหมวดหมู่สินค้า
          </h3>
          <div className="flex gap-2 mb-4">
            <input
              type="text"
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value)}
              placeholder="ชื่อหมวดหมู่ใหม่..."
              className="flex-1 px-4 py-2 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none"
            />
            <button
              onClick={addCategory}
              className="p-2 bg-blue-50 text-blue-600 rounded-xl hover:bg-blue-100 transition-colors"
            >
              <Plus size={24} />
            </button>
          </div>
          <div className="space-y-2 max-h-64 overflow-y-auto pr-2">
            {categories.map((cat, index) => (
              <div key={cat} className="flex items-center justify-between p-3 bg-gray-50 rounded-xl group">
                <div className="flex items-center gap-3">
                  <span className="text-xs text-gray-400 font-mono w-4">{index + 1}</span>
                  <span className="text-gray-700">{cat}</span>
                </div>
                <button
                  onClick={() => removeCategory(cat)}
                  className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all opacity-0 group-hover:opacity-100"
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
            {categories.length === 0 && (
              <p className="text-center text-gray-400 py-4 italic">ยังไม่มีหมวดหมู่</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
