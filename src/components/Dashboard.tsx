import React, { useState, useEffect, useMemo } from 'react';
import { Item, TelegramConfig, AppConfig, ItemExpiry } from '../types';
import { differenceInDays, parseISO, startOfDay } from 'date-fns';
import { AlertTriangle, Package, Clock, CheckCircle, AlertOctagon, CalendarDays, Bell, Settings, ChevronRight, Calendar, History, Info, PieChart as PieChartIcon, BarChart3 as BarChartIcon, Edit2, Trash2, X, Plus } from 'lucide-react';
import { getCurrentShift } from '../utils/shift';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip as RechartsTooltip, BarChart, Bar, XAxis, YAxis, CartesianGrid, Legend } from 'recharts';
import { doc, getDoc, setDoc, onSnapshot, runTransaction } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../utils/firebase';
import { ConfirmModal } from './ConfirmModal';
import { generateId } from '../utils/storage';

interface DashboardProps {
  items: Item[];
  setItems: (items: Item[]) => void;
  isAdmin?: boolean;
  config: AppConfig;
  isQuotaFull?: boolean;
}

export const Dashboard: React.FC<DashboardProps> = ({ items, setItems, isAdmin, config, isQuotaFull }) => {
  const [showTelegramConfig, setShowTelegramConfig] = useState(false);
  const [telegramConfig, setTelegramConfig] = useState<TelegramConfig>({ botToken: '', chatId: '', enabled: false });
  const [isTestingTelegram, setIsTestingTelegram] = useState(false);
  const [telegramTestResult, setTelegramTestResult] = useState<{success: boolean, message: string} | null>(null);

  // Edit Modal states
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<Item | null>(null);
  const [formData, setFormData] = useState<Partial<Item>>({
    name: '', category: config.categories[0] || '', quantity: 0, minQuantity: 0, barcode: '', unit: '', unitPrice: 0, expiryDate: '', expiryDates: [], location: '', notes: '', checkFrequency: 'Monthly'
  });
  const [itemToDelete, setItemToDelete] = useState<string | null>(null);
  const [notification, setNotification] = useState<{success: boolean, message: string} | null>(null);

  const showNotification = (success: boolean, message: string) => {
    setNotification({ success, message });
    setTimeout(() => setNotification(null), 3000);
  };

  useEffect(() => {
    // Try to load from cache first
    const cachedConfig = localStorage.getItem('telegram_config');
    if (cachedConfig) {
      try {
        setTelegramConfig(JSON.parse(cachedConfig));
      } catch (e) {
        console.error('Failed to parse cached telegram config', e);
      }
    }

    if (isQuotaFull) return;

    const unsubscribe = onSnapshot(doc(db, 'config', 'telegram'), (docSnap) => {
      if (docSnap.exists()) {
        const configData = docSnap.data() as TelegramConfig;
        setTelegramConfig(configData);
        localStorage.setItem('telegram_config', JSON.stringify(configData));
      }
    }, (error: any) => {
      if (error.message?.includes('Quota exceeded') || error.code === 'resource-exhausted') {
        console.warn('Telegram config fetch failed due to quota - using cached version');
        unsubscribe(); // Stop internal retries
      } else {
        handleFirestoreError(error, OperationType.GET, 'config/telegram');
      }
    });

    return () => unsubscribe();
  }, [isQuotaFull]);

  // Expiry and Stock Logic
  const flatItems = useMemo(() => {
    const list: any[] = [];
    items.forEach(item => {
      if (item.expiryDates && item.expiryDates.length > 0) {
        item.expiryDates.forEach(lot => {
          list.push({ ...item, id: `${item.id}-${lot.id}`, quantity: lot.quantity, expiryDate: lot.date, _originalItem: item });
        });
      } else {
        list.push({ ...item, _originalItem: item });
      }
    });
    return list;
  }, [items]);

  const expired = useMemo(() => flatItems.filter(item => {
    if (!item.expiryDate || item.quantity <= 0) return false;
    return differenceInDays(parseISO(item.expiryDate), startOfDay(new Date())) < 0;
  }), [flatItems]);

  const expiring7Days = useMemo(() => flatItems.filter(item => {
    if (!item.expiryDate || item.quantity <= 0) return false;
    const days = differenceInDays(parseISO(item.expiryDate), startOfDay(new Date()));
    return days >= 0 && days <= 7;
  }), [flatItems]);

  const expiring30Days = useMemo(() => flatItems.filter(item => {
    if (!item.expiryDate || item.quantity <= 0) return false;
    const days = differenceInDays(parseISO(item.expiryDate), startOfDay(new Date()));
    return days > 7 && days <= 30;
  }), [flatItems]);

  const expiring90Days = useMemo(() => flatItems.filter(item => {
    if (!item.expiryDate || item.quantity <= 0) return false;
    const days = differenceInDays(parseISO(item.expiryDate), startOfDay(new Date()));
    return days > 30 && days <= 90;
  }), [flatItems]);

  const lowStockItems = useMemo(() => items.filter(item => 
    item.minQuantity !== undefined && item.minQuantity > 0 && item.quantity <= item.minQuantity
  ), [items]);

  // Automatic daily notification
  useEffect(() => {
    if (!telegramConfig.enabled || !telegramConfig.botToken || !telegramConfig.chatId || items.length === 0 || isQuotaFull) return;

    const todayStr = new Date().toISOString().split('T')[0];
    
    // Check locally first to avoid unnecessary db writes on every mount
    const sentThisSession = sessionStorage.getItem('telegram_attempted_' + todayStr);
    if (sentThisSession || telegramConfig.lastNotificationSentDate === todayStr) return;

    const exactExpired = flatItems.filter(item => {
      if (!item.expiryDate || item.quantity <= 0) return false;
      const days = differenceInDays(parseISO(item.expiryDate), startOfDay(new Date()));
      return days === -1 || days === 0; // Just expired
    });
    
    const exact7Days = flatItems.filter(item => {
      if (!item.expiryDate || item.quantity <= 0) return false;
      const days = differenceInDays(parseISO(item.expiryDate), startOfDay(new Date()));
      return days === 7;
    });

    const exact30Days = flatItems.filter(item => {
      if (!item.expiryDate || item.quantity <= 0) return false;
      const days = differenceInDays(parseISO(item.expiryDate), startOfDay(new Date()));
      return days === 30;
    });

    const exact90Days = flatItems.filter(item => {
      if (!item.expiryDate || item.quantity <= 0) return false;
      const days = differenceInDays(parseISO(item.expiryDate), startOfDay(new Date()));
      return days === 90;
    });

    const itemsToNotify = [...exactExpired, ...exact7Days, ...exact30Days, ...exact90Days, ...lowStockItems];
    if (itemsToNotify.length === 0) return;

    const checkAndSendNotification = async () => {
      try {
        const configRef = doc(db, 'config', 'telegram');
        const shouldSend = await runTransaction(db, async (transaction) => {
          const sfDoc = await transaction.get(configRef);
          if (!sfDoc.exists()) {
             return false;
          }

          const data = sfDoc.data() as TelegramConfig;
          if (data.lastNotificationSentDate === todayStr) {
             return false; // Already sent today globally
          }

          // We are the first to claim it! Update the date immediately
          transaction.update(configRef, { lastNotificationSentDate: todayStr });
          return true;
        });

        if (shouldSend) {
          sessionStorage.setItem('telegram_attempted_' + todayStr, 'true');
          await sendExpiryNotificationSilent(exactExpired, exact7Days, exact30Days, exact90Days, lowStockItems, telegramConfig);
        }
      } catch (e: any) {
        if (e.message?.includes('Quota exceeded') || e.code === 'resource-exhausted') {
          console.warn('Cannot run telegram transaction due to quota limit');
        } else {
          console.error("Transaction failed: ", e);
        }
      }
    };

    checkAndSendNotification();
  }, [telegramConfig, flatItems, lowStockItems, isQuotaFull]);

  const sendExpiryNotificationSilent = async (expiredItems: Item[], expiring7DaysItems: Item[], expiring30DaysItems: Item[], expiring90DaysItems: Item[], lowStockItems: Item[], config: TelegramConfig) => {
    try {
      let message = `🚨 *แจ้งเตือนประจำวัน: รายการยา/เวชภัณฑ์ใกล้หมดอายุ และของใกล้หมด*\n\n`;
      
      if (expiredItems.length > 0) {
        message += `❌ *หมดอายุแล้ว (${expiredItems.length} รายการ):*\n`;
        expiredItems.slice(0, 5).forEach(item => {
          message += `- ${item.name} (${item.location})\n`;
        });
        if (expiredItems.length > 5) message += `- และอื่นๆ อีก ${expiredItems.length - 5} รายการ\n`;
        message += `\n`;
      }

      if (expiring7DaysItems.length > 0) {
        message += `⚠️ *หมดอายุใน 7 วัน (${expiring7DaysItems.length} รายการ):*\n`;
        expiring7DaysItems.slice(0, 5).forEach(item => {
          message += `- ${item.name} (${item.location})\n`;
        });
        if (expiring7DaysItems.length > 5) message += `- และอื่นๆ อีก ${expiring7DaysItems.length - 5} รายการ\n`;
        message += `\n`;
      }

      if (expiring30DaysItems.length > 0) {
        message += `⏳ *หมดอายุใน 30 วัน (${expiring30DaysItems.length} รายการ):*\n`;
        expiring30DaysItems.slice(0, 5).forEach(item => {
          message += `- ${item.name} (${item.location})\n`;
        });
        if (expiring30DaysItems.length > 5) message += `- และอื่นๆ อีก ${expiring30DaysItems.length - 5} รายการ\n`;
        message += `\n`;
      }

      if (expiring90DaysItems.length > 0) {
        message += `🟢 *หมดอายุใน 90 วัน (${expiring90DaysItems.length} รายการ):*\n`;
        expiring90DaysItems.slice(0, 5).forEach(item => {
          message += `- ${item.name} (${item.location})\n`;
        });
        if (expiring90DaysItems.length > 5) message += `- และอื่นๆ อีก ${expiring90DaysItems.length - 5} รายการ\n`;
        message += `\n`;
      }

      if (lowStockItems.length > 0) {
        message += `📉 *ของใกล้หมด/ต่ำกว่าจุดสั่งซื้อ (${lowStockItems.length} รายการ):*\n`;
        lowStockItems.slice(0, 5).forEach(item => {
          message += `- ${item.name} (เหลือ ${item.quantity} ${item.unit})\n`;
        });
        if (lowStockItems.length > 5) message += `- และอื่นๆ อีก ${lowStockItems.length - 5} รายการ\n`;
      }
      
      const response = await fetch(`https://api.telegram.org/bot${config.botToken}/sendMessage`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          chat_id: config.chatId,
          text: message,
          parse_mode: 'Markdown',
        }),
      });

      const data = await response.json();
      return data.ok;
    } catch (error) {
      console.error('Failed to send silent telegram notification', error);
      return false;
    }
  };
  const totalItems = items.length;
  
  const totalValue = items.reduce((sum, item) => {
    if (item.unitPrice !== undefined && item.quantity > 0) {
      return sum + (item.unitPrice * item.quantity);
    }
    return sum;
  }, 0);
  
  const currentShift = getCurrentShift();
  const todayStr = new Date().toISOString().split('T')[0];
  
  const uncheckedItems = items.filter(item => {
    if (!item.lastChecked) return true;
    const checkedDateStr = item.lastChecked.split('T')[0];
    return !(checkedDateStr === todayStr && item.lastCheckedShift === currentShift);
  });

  const uncheckedValue = uncheckedItems.reduce((sum, item) => sum + ((item.unitPrice || 0) * item.quantity), 0);

  const lowStockValue = lowStockItems.reduce((sum, item) => {
    if (item.unitPrice !== undefined && item.quantity > 0) {
      return sum + (item.unitPrice * item.quantity);
    }
    return sum;
  }, 0);

  const expiredValue = expired.reduce((sum, item) => {
    if (item.unitPrice !== undefined && item.quantity > 0) {
      return sum + (item.unitPrice * item.quantity);
    }
    return sum;
  }, 0);

  const expiring7DaysValue = expiring7Days.reduce((sum, item) => {
    if (item.unitPrice !== undefined && item.quantity > 0) {
      return sum + (item.unitPrice * item.quantity);
    }
    return sum;
  }, 0);

  const expiring30DaysValue = expiring30Days.reduce((sum, item) => {
    if (item.unitPrice !== undefined && item.quantity > 0) {
      return sum + (item.unitPrice * item.quantity);
    }
    return sum;
  }, 0);

  const expiring90DaysValue = expiring90Days.reduce((sum, item) => {
    if (item.unitPrice !== undefined && item.quantity > 0) {
      return sum + (item.unitPrice * item.quantity);
    }
    return sum;
  }, 0);

  const normalItems = flatItems.filter(item => {
    if (!item.expiryDate) return true;
    const days = differenceInDays(parseISO(item.expiryDate), startOfDay(new Date()));
    return days > 90;
  });

  // Chart Data
  const expiryData = [
    { name: 'หมดอายุแล้ว', value: expired.length, color: '#b91c1c' },
    { name: 'หมดอายุใน 7 วัน', value: expiring7Days.length, color: '#ef4444' },
    { name: 'หมดอายุใน 30 วัน', value: expiring30Days.length, color: '#f97316' },
    { name: 'หมดอายุใน 90 วัน', value: expiring90Days.length, color: '#eab308' },
    { name: 'ปกติ', value: normalItems.length, color: '#22c55e' },
  ].filter(d => d.value > 0);

  const categoryData = config.categories.map((cat, index) => {
    const categoryItems = items.filter(i => i.category === cat);
    const colors = ['#3b82f6', '#8b5cf6', '#10b981', '#f59e0b', '#ef4444', '#6b7280', '#ec4899', '#06b6d4'];
    return {
      name: cat,
      value: categoryItems.length,
      totalValue: categoryItems.reduce((sum, i) => sum + ((i.unitPrice || 0) * i.quantity), 0),
      color: colors[index % colors.length]
    };
  }).filter(d => d.value > 0);

  const handleSaveTelegramConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await setDoc(doc(db, 'config', 'telegram'), telegramConfig);
      // Update cache immediately on save
      localStorage.setItem('telegram_config', JSON.stringify(telegramConfig));
      setShowTelegramConfig(false);
      showNotification(true, 'บันทึกการตั้งค่า Telegram เรียบร้อยแล้ว');
    } catch (error: any) {
      if (error.message?.includes('Quota exceeded') || error.code === 'resource-exhausted') {
        // Even if save fails to cloud, keep it locally so it works for the current session
        localStorage.setItem('telegram_config', JSON.stringify(telegramConfig));
        setShowTelegramConfig(false);
        showNotification(true, 'บันทึกสำเร็จชั่วคราว (โหมดออฟไลน์เนื่องจากโควตาเต็ม)');
      } else {
        handleFirestoreError(error, OperationType.WRITE, 'config/telegram');
        showNotification(false, 'เกิดข้อผิดพลาดในการบันทึกการตั้งค่า');
      }
    }
  };

  const testTelegramNotification = async () => {
    if (!telegramConfig.botToken || !telegramConfig.chatId) {
      setTelegramTestResult({ success: false, message: 'กรุณากรอก Bot Token และ Chat ID' });
      return;
    }

    setIsTestingTelegram(true);
    setTelegramTestResult(null);

    try {
      const message = `🔔 *ทดสอบระบบแจ้งเตือนคลังห้องผ่าตัด*\n\nระบบสามารถส่งข้อความแจ้งเตือนผ่าน Telegram ได้ตามปกติ\n\nเวลา: ${new Date().toLocaleString('th-TH')}`;
      
      const response = await fetch(`https://api.telegram.org/bot${telegramConfig.botToken}/sendMessage`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          chat_id: telegramConfig.chatId,
          text: message,
          parse_mode: 'Markdown',
        }),
      });

      const data = await response.json();
      
      if (data.ok) {
        setTelegramTestResult({ success: true, message: 'ส่งข้อความทดสอบสำเร็จ!' });
      } else {
        setTelegramTestResult({ success: false, message: `เกิดข้อผิดพลาด: ${data.description}` });
      }
    } catch (error) {
      setTelegramTestResult({ success: false, message: 'ไม่สามารถเชื่อมต่อกับ Telegram API ได้' });
    } finally {
      setIsTestingTelegram(false);
    }
  };

  const openEditModal = (item: Item) => {
    setEditingItem(item);
    setFormData(item);
    setIsEditModalOpen(true);
  };

  const handleSaveItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (editingItem) {
      const cleanFormData = { ...formData };
      Object.keys(cleanFormData).forEach(key => {
        const value = cleanFormData[key as keyof typeof cleanFormData];
        if (value === undefined || (typeof value === 'number' && isNaN(value))) {
          delete cleanFormData[key as keyof typeof cleanFormData];
        }
      });
      const updatedItems = items.map(i => i.id === editingItem.id ? { ...i, ...cleanFormData } as Item : i);
      setItems(updatedItems);
    }
    setIsEditModalOpen(false);
    setEditingItem(null);
  };

  const handleDeleteItem = (id: string) => {
    setItemToDelete(id);
  };

  const confirmDelete = () => {
    if (itemToDelete) {
      const updatedItems = items.filter(i => i.id !== itemToDelete);
      setItems(updatedItems);
      setItemToDelete(null);
    }
  };

  const sendExpiryNotification = async () => {
    if (!telegramConfig.enabled || !telegramConfig.botToken || !telegramConfig.chatId) return;

    const itemsToNotify = [...expired, ...expiring7Days, ...expiring30Days, ...expiring90Days, ...lowStockItems];
    if (itemsToNotify.length === 0) {
      showNotification(false, 'ไม่มีรายการที่ใกล้หมดอายุหรือของใกล้หมด');
      return;
    }

    setIsTestingTelegram(true);
    
    try {
      let message = `🚨 *แจ้งเตือนรายการยา/เวชภัณฑ์ใกล้หมดอายุ และของใกล้หมด*\n\n`;
      
      if (expired.length > 0) {
        message += `❌ *หมดอายุแล้ว (${expired.length} รายการ):*\n`;
        expired.slice(0, 5).forEach(item => {
          message += `- ${item.name} (${item.location})\n`;
        });
        if (expired.length > 5) message += `- และอื่นๆ อีก ${expired.length - 5} รายการ\n`;
        message += `\n`;
      }

      if (expiring7Days.length > 0) {
        message += `⚠️ *หมดอายุใน 7 วัน (${expiring7Days.length} รายการ):*\n`;
        expiring7Days.slice(0, 5).forEach(item => {
          message += `- ${item.name} (${item.location})\n`;
        });
        if (expiring7Days.length > 5) message += `- และอื่นๆ อีก ${expiring7Days.length - 5} รายการ\n`;
        message += `\n`;
      }

      if (expiring30Days.length > 0) {
        message += `⏳ *หมดอายุใน 30 วัน (${expiring30Days.length} รายการ):*\n`;
        expiring30Days.slice(0, 5).forEach(item => {
          message += `- ${item.name} (${item.location})\n`;
        });
        if (expiring30Days.length > 5) message += `- และอื่นๆ อีก ${expiring30Days.length - 5} รายการ\n`;
        message += `\n`;
      }

      if (expiring90Days.length > 0) {
        message += `🟢 *หมดอายุใน 90 วัน (${expiring90Days.length} รายการ):*\n`;
        expiring90Days.slice(0, 5).forEach(item => {
          message += `- ${item.name} (${item.location})\n`;
        });
        if (expiring90Days.length > 5) message += `- และอื่นๆ อีก ${expiring90Days.length - 5} รายการ\n`;
        message += `\n`;
      }

      if (lowStockItems.length > 0) {
        message += `📉 *ของใกล้หมด/ต่ำกว่าจุดสั่งซื้อ (${lowStockItems.length} รายการ):*\n`;
        lowStockItems.slice(0, 5).forEach(item => {
          message += `- ${item.name} (เหลือ ${item.quantity} ${item.unit})\n`;
        });
        if (lowStockItems.length > 5) message += `- และอื่นๆ อีก ${lowStockItems.length - 5} รายการ\n`;
      }
      
      const response = await fetch(`https://api.telegram.org/bot${telegramConfig.botToken}/sendMessage`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          chat_id: telegramConfig.chatId,
          text: message,
          parse_mode: 'Markdown',
        }),
      });

      const data = await response.json();
      
      if (data.ok) {
        showNotification(true, 'ส่งการแจ้งเตือนสำเร็จ');
      } else {
        showNotification(false, `เกิดข้อผิดพลาด: ${data.description}`);
      }
    } catch (error) {
      showNotification(false, 'ไม่สามารถเชื่อมต่อกับ Telegram API ได้');
    } finally {
      setIsTestingTelegram(false);
    }
  };

  return (
    <div className="space-y-6 mb-8 relative">
      {notification && (
        <div className={`fixed top-4 right-4 z-50 p-4 rounded-lg shadow-lg text-white font-medium animate-in slide-in-from-top-4 ${notification.success ? 'bg-green-600' : 'bg-red-600'}`}>
          {notification.message}
        </div>
      )}
      <div className="flex justify-between items-center">
        <h2 className="text-2xl font-bold text-gray-800">ภาพรวมคลังสินค้า</h2>
        
        <div className="flex gap-2">
          {telegramConfig.enabled && (
            <button
              onClick={sendExpiryNotification}
              disabled={isTestingTelegram || (expired.length === 0 && expiring7Days.length === 0 && expiring30Days.length === 0 && expiring90Days.length === 0 && lowStockItems.length === 0)}
              className="flex items-center gap-2 px-4 py-2 bg-blue-100 text-blue-700 rounded-lg hover:bg-blue-200 transition-colors text-sm font-medium disabled:opacity-50"
            >
              <Bell size={16} /> ส่งแจ้งเตือน
            </button>
          )}
          
          {isAdmin && (
            <button
              onClick={() => setShowTelegramConfig(!showTelegramConfig)}
              className="flex items-center gap-2 px-4 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition-colors text-sm font-medium"
            >
              <Settings size={16} /> ตั้งค่า Telegram
            </button>
          )}
        </div>
      </div>

      {showTelegramConfig && isAdmin && (
        <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-200 mb-6 animate-in fade-in slide-in-from-top-4">
          <div className="flex items-center gap-3 mb-4">
            <div className="p-2 bg-blue-100 text-blue-600 rounded-lg">
              <Bell size={20} />
            </div>
            <h3 className="text-lg font-semibold text-gray-900">ตั้งค่าการแจ้งเตือนผ่าน Telegram</h3>
          </div>
          
          <form onSubmit={handleSaveTelegramConfig} className="space-y-4">
            <div className="flex items-center gap-2 mb-4">
              <input
                type="checkbox"
                id="enableTelegram"
                checked={telegramConfig.enabled}
                onChange={(e) => setTelegramConfig({...telegramConfig, enabled: e.target.checked})}
                className="w-4 h-4 text-blue-600 rounded border-gray-300 focus:ring-blue-500"
              />
              <label htmlFor="enableTelegram" className="text-sm font-medium text-gray-700">
                เปิดใช้งานการแจ้งเตือนผ่าน Telegram
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Bot Token</label>
                <input
                  type="text"
                  value={telegramConfig.botToken}
                  onChange={(e) => setTelegramConfig({...telegramConfig, botToken: e.target.value})}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="123456789:ABCdefGHIjklMNOpqrsTUVwxyz"
                  disabled={!telegramConfig.enabled}
                />
                <p className="text-xs text-gray-500 mt-1">ได้จาก @BotFather ใน Telegram</p>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Chat ID</label>
                <input
                  type="text"
                  value={telegramConfig.chatId}
                  onChange={(e) => setTelegramConfig({...telegramConfig, chatId: e.target.value})}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500"
                  placeholder="-1001234567890"
                  disabled={!telegramConfig.enabled}
                />
                <p className="text-xs text-gray-500 mt-1">ID ของกลุ่มหรือผู้ใช้ที่ต้องการให้ส่งข้อความ</p>
              </div>
            </div>

            {telegramTestResult && (
              <div className={`p-3 rounded-lg text-sm ${telegramTestResult.success ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>
                {telegramTestResult.message}
              </div>
            )}

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={testTelegramNotification}
                disabled={!telegramConfig.enabled || isTestingTelegram}
                className="px-4 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition-colors text-sm font-medium disabled:opacity-50"
              >
                {isTestingTelegram ? 'กำลังทดสอบ...' : 'ทดสอบส่งข้อความ'}
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors text-sm font-medium"
              >
                บันทึกการตั้งค่า
              </button>
            </div>
          </form>
        </div>
      )}
      {uncheckedItems.length > 0 && (
        <div className="bg-red-50 border-l-4 border-red-500 p-4 rounded-r-xl shadow-sm flex items-start gap-3">
          <AlertOctagon className="text-red-500 mt-0.5" size={24} />
          <div>
            <h3 className="text-red-800 font-bold text-lg">แจ้งเตือน: มีรายการที่ยังไม่ได้ตรวจเช็ค!</h3>
            <p className="text-red-600 mt-1">
              ประจำวันที่ {new Date().toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' })} 
              มี {uncheckedItems.length} รายการที่ยังไม่ได้ทำการตรวจเช็คในเวรปัจจุบัน ({currentShift}) 
              {uncheckedValue > 0 && <span className="font-bold"> (มูลค่ารวม: ฿{uncheckedValue.toLocaleString()})</span>}
              กรุณาไปที่เมนู "เช็คลิสต์ประจำเวร" เพื่อดำเนินการ
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        <div className="bg-gradient-to-br from-white to-blue-50 p-5 rounded-2xl shadow-md border border-blue-100 flex flex-col relative overflow-hidden group">
          <div className="absolute -right-4 -top-4 w-24 h-24 bg-blue-100 rounded-full opacity-50 group-hover:scale-110 transition-transform"></div>
          <div className="flex items-center gap-3 mb-3 relative z-10">
            <div className="p-2.5 bg-blue-600 text-white rounded-xl shadow-sm"><Package size={20} /></div>
            <p className="text-sm font-semibold text-blue-900">รายการทั้งหมด</p>
          </div>
          <div className="flex items-baseline gap-2 relative z-10 mt-auto">
            <p className="text-4xl font-black text-blue-700 tracking-tight">{totalItems}</p>
            {totalValue > 0 && (
              <p className="text-sm font-medium text-blue-500">
                (฿{totalValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
              </p>
            )}
          </div>
        </div>

        <div className={`p-5 rounded-2xl shadow-md border flex flex-col relative overflow-hidden group ${expired.length > 0 ? 'animate-blink-red' : 'bg-gradient-to-br from-white to-red-50 border-red-100'}`}>
          <div className="absolute -right-4 -top-4 w-24 h-24 bg-red-100 rounded-full opacity-50 group-hover:scale-110 transition-transform"></div>
          <div className="flex items-center gap-3 mb-3 relative z-10">
            <div className="p-2.5 bg-red-600 text-white rounded-xl shadow-sm"><AlertTriangle size={20} /></div>
            <p className="text-sm font-semibold text-red-900">หมดอายุแล้ว</p>
          </div>
          <div className="flex items-baseline gap-2 relative z-10 mt-auto">
            <p className="text-4xl font-black text-red-700 tracking-tight">{expired.length}</p>
            {expiredValue > 0 && (
              <p className="text-sm font-medium text-red-500">
                (฿{expiredValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
              </p>
            )}
          </div>
        </div>

        <div className={`p-5 rounded-2xl shadow-md border flex flex-col relative overflow-hidden group ${expiring7Days.length > 0 ? 'animate-blink-dark-orange' : 'bg-gradient-to-br from-white to-orange-50 border-orange-100'}`}>
          <div className="absolute -right-4 -top-4 w-24 h-24 bg-orange-100 rounded-full opacity-50 group-hover:scale-110 transition-transform"></div>
          <div className="flex items-center gap-3 mb-3 relative z-10">
            <div className="p-2.5 bg-orange-500 text-white rounded-xl shadow-sm"><Clock size={20} /></div>
            <p className="text-sm font-semibold text-orange-900">หมดอายุใน 7 วัน</p>
          </div>
          <div className="flex items-baseline gap-2 relative z-10 mt-auto">
            <p className="text-4xl font-black text-orange-600 tracking-tight">{expiring7Days.length}</p>
            {expiring7DaysValue > 0 && (
              <p className="text-sm font-medium text-orange-400">
                (฿{expiring7DaysValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
              </p>
            )}
          </div>
        </div>

        <div className={`p-5 rounded-2xl shadow-md border flex flex-col relative overflow-hidden group ${expiring30Days.length > 0 ? 'animate-blink-orange' : 'bg-gradient-to-br from-white to-amber-50 border-amber-100'}`}>
          <div className="absolute -right-4 -top-4 w-24 h-24 bg-amber-100 rounded-full opacity-50 group-hover:scale-110 transition-transform"></div>
          <div className="flex items-center gap-3 mb-3 relative z-10">
            <div className="p-2.5 bg-amber-500 text-white rounded-xl shadow-sm"><CalendarDays size={20} /></div>
            <p className="text-sm font-semibold text-amber-900">หมดอายุใน 30 วัน</p>
          </div>
          <div className="flex items-baseline gap-2 relative z-10 mt-auto">
            <p className="text-4xl font-black text-amber-600 tracking-tight">{expiring30Days.length}</p>
            {expiring30DaysValue > 0 && (
              <p className="text-sm font-medium text-amber-500">
                (฿{expiring30DaysValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
              </p>
            )}
          </div>
        </div>

        <div className="bg-gradient-to-br from-white to-emerald-50 p-5 rounded-2xl shadow-md border border-emerald-100 flex flex-col relative overflow-hidden group">
          <div className="absolute -right-4 -top-4 w-24 h-24 bg-emerald-100 rounded-full opacity-50 group-hover:scale-110 transition-transform"></div>
          <div className="flex items-center gap-3 mb-3 relative z-10">
            <div className="p-2.5 bg-emerald-500 text-white rounded-xl shadow-sm"><CheckCircle size={20} /></div>
            <p className="text-sm font-semibold text-emerald-900">หมดอายุใน 90 วัน</p>
          </div>
          <div className="flex items-baseline gap-2 relative z-10 mt-auto">
            <p className="text-4xl font-black text-emerald-600 tracking-tight">{expiring90Days.length}</p>
            {expiring90DaysValue > 0 && (
              <p className="text-sm font-medium text-emerald-500">
                (฿{expiring90DaysValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
              </p>
            )}
          </div>
        </div>

        <div className={`p-5 rounded-2xl shadow-md border flex flex-col relative overflow-hidden group ${lowStockItems.length > 0 ? 'animate-blink-rose' : 'bg-gradient-to-br from-white to-rose-50 border-rose-100'}`}>
          <div className="absolute -right-4 -top-4 w-24 h-24 bg-rose-100 rounded-full opacity-50 group-hover:scale-110 transition-transform"></div>
          <div className="flex items-center gap-3 mb-3 relative z-10">
            <div className="p-2.5 bg-rose-500 text-white rounded-xl shadow-sm"><AlertOctagon size={20} /></div>
            <p className="text-sm font-semibold text-rose-900">ของใกล้หมด (จุดสั่งซื้อ)</p>
          </div>
          <div className="flex items-baseline gap-2 relative z-10 mt-auto">
            <p className="text-4xl font-black text-rose-600 tracking-tight">{lowStockItems.length}</p>
            {lowStockValue > 0 && (
              <p className="text-sm font-medium text-rose-400">
                (฿{lowStockValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-6">
        {/* Expiry Status Chart */}
        <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100">
          <h3 className="text-lg font-bold text-gray-800 mb-4 flex items-center gap-2">
            <PieChartIcon size={20} className="text-blue-600" />
            สถานะวันหมดอายุ
          </h3>
          <div className="h-64">
            {expiryData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={expiryData}
                    cx="50%"
                    cy="50%"
                    innerRadius={60}
                    outerRadius={80}
                    paddingAngle={5}
                    dataKey="value"
                  >
                    {expiryData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <RechartsTooltip 
                    formatter={(value: number) => [`${value} รายการ`, 'จำนวน']}
                    contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                  />
                  <Legend verticalAlign="bottom" height={36} />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-gray-400">
                ไม่มีข้อมูลวันหมดอายุ
              </div>
            )}
          </div>
        </div>

        {/* Category Distribution Chart */}
        <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100">
          <h3 className="text-lg font-bold text-gray-800 mb-4 flex items-center gap-2">
            <BarChartIcon size={20} className="text-purple-600" />
            สัดส่วนหมวดหมู่สินค้า
          </h3>
          <div className="h-64">
            {categoryData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={categoryData}
                  margin={{ top: 5, right: 30, left: 20, bottom: 5 }}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f3f4f6" />
                  <XAxis dataKey="name" tick={{fontSize: 12}} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} axisLine={false} tickLine={false} />
                  <RechartsTooltip 
                    cursor={{fill: '#f9fafb'}}
                    formatter={(value: number, name: string, props: any) => {
                      if (name === 'จำนวน') return [`${value} รายการ`, name];
                      if (name === 'มูลค่ารวม') return [`฿${value.toLocaleString()}`, name];
                      return [value, name];
                    }}
                    contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                  />
                  <Legend verticalAlign="top" align="right" iconType="circle" />
                  <Bar name="จำนวน" dataKey="value" radius={[4, 4, 0, 0]}>
                    {categoryData.map((entry, index) => (
                      <Cell key={`cell-count-${index}`} fill={entry.color} opacity={0.6} />
                    ))}
                  </Bar>
                  <Bar name="มูลค่ารวม" dataKey="totalValue" radius={[4, 4, 0, 0]}>
                    {categoryData.map((entry, index) => (
                      <Cell key={`cell-value-${index}`} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-gray-400">
                ไม่มีข้อมูลสินค้า
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Low Stock Items Section */}
      {lowStockItems.length > 0 && (
        <div className="mt-8 bg-white rounded-xl shadow-sm border border-rose-100 overflow-hidden">
          <div className="bg-gradient-to-r from-rose-50 to-white p-4 border-b border-rose-100 flex items-center justify-between">
            <h3 className="text-lg font-bold text-rose-800 flex items-center gap-2">
              <AlertOctagon size={20} />
              รายการของใกล้หมด / ต่ำกว่าจุดสั่งซื้อ ({lowStockItems.length})
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wider">
                  <th className="p-4 font-medium border-b border-gray-100 w-12 text-center">#</th>
                  <th className="p-4 font-medium border-b border-gray-100">ชื่อรายการ</th>
                  <th className="p-4 font-medium border-b border-gray-100">สถานที่</th>
                  <th className="p-4 font-medium border-b border-gray-100">จำนวนคงเหลือ</th>
                  <th className="p-4 font-medium border-b border-gray-100">จุดสั่งซื้อ</th>
                  <th className="p-4 font-medium border-b border-gray-100">มูลค่า</th>
                  <th className="p-4 font-medium border-b border-gray-100">สถานะ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {lowStockItems.map((item, index) => (
                  <tr key={item.id} className="hover:bg-rose-50/30 transition-colors">
                    <td className="p-4 text-center text-xs text-gray-400 font-mono">{index + 1}</td>
                    <td className="p-4 font-medium text-gray-800">{item.name}</td>
                    <td className="p-4 text-sm text-gray-600">{item.location}</td>
                    <td className="p-4 text-sm font-bold text-rose-600">{item.quantity} {item.unit}</td>
                    <td className="p-4 text-sm text-gray-600">{item.minQuantity} {item.unit}</td>
                    <td className="p-4 text-sm text-gray-600">
                      {item.unitPrice ? `฿${(item.unitPrice * item.quantity).toLocaleString()}` : '-'}
                    </td>
                    <td className="p-4 text-sm">
                      <span className="px-2 py-1 bg-rose-100 text-rose-700 rounded-md text-xs font-bold">ต้องสั่งซื้อเพิ่ม</span>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-rose-50/50 font-bold">
                <tr>
                  <td colSpan={5} className="p-4 text-right text-rose-800">มูลค่ารวมที่ต้องสั่งซื้อ:</td>
                  <td className="p-4 text-rose-700">฿{lowStockValue.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* Detailed Expiry Breakdown */}
      <div className="mt-8 space-y-8">
        {/* Expired Items Section */}
        {expired.length > 0 && (
          <div className="bg-white rounded-xl shadow-sm border border-red-100 overflow-hidden">
            <div className="bg-red-50 p-4 border-b border-red-100 flex items-center justify-between">
              <h3 className="text-lg font-bold text-red-800 flex items-center gap-2">
                <AlertTriangle size={20} />
                รายการที่หมดอายุแล้ว ({expired.length})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wider">
                    <th className="p-4 font-medium border-b border-gray-100 w-12 text-center">#</th>
                    <th className="p-4 font-medium border-b border-gray-100">ชื่อรายการ</th>
                    <th className="p-4 font-medium border-b border-gray-100">สถานที่</th>
                    <th className="p-4 font-medium border-b border-gray-100">จำนวน</th>
                    <th className="p-4 font-medium border-b border-gray-100">วันหมดอายุ</th>
                    <th className="p-4 font-medium border-b border-gray-100">มูลค่าเสียหาย</th>
                    <th className="p-4 font-medium border-b border-gray-100 text-right">จัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {expired.map((item, index) => (
                    <tr key={item.id} className="hover:bg-red-50/30 transition-colors">
                      <td className="p-4 text-center text-xs text-gray-400 font-mono">{index + 1}</td>
                      <td className="p-4 font-medium text-gray-800">{item.name}</td>
                      <td className="p-4 text-sm text-gray-600">{item.location}</td>
                      <td className="p-4 text-sm text-gray-600">{item.quantity} {item.unit}</td>
                      <td className="p-4 text-sm font-bold text-red-600">{item.expiryDate}</td>
                      <td className="p-4 text-sm text-gray-600">
                        {item.unitPrice ? `฿${(item.unitPrice * item.quantity).toLocaleString()}` : '-'}
                      </td>
                      <td className="p-4 text-right">
                        <div className="flex justify-end gap-2">
                          <button 
                            onClick={() => openEditModal(item)}
                            className="p-1.5 text-gray-600 hover:bg-gray-100 rounded-md transition-colors"
                            title="แก้ไขรายการ"
                          >
                            <Edit2 size={16} />
                          </button>
                          <button 
                            onClick={() => handleDeleteItem(item.id)}
                            className="p-1.5 text-red-600 hover:bg-red-50 rounded-md transition-colors"
                            title="ลบรายการ"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-red-50/50 font-bold">
                  <tr>
                    <td colSpan={5} className="p-4 text-right text-red-800">มูลค่าความเสียหายรวม:</td>
                    <td className="p-4 text-red-700">฿{expiredValue.toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                    <td></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}
        {/* Nearing Expiration Breakdown */}
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          {/* Next Week */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden flex flex-col">
            <div className="p-4 border-b border-gray-100 bg-red-50/50 flex items-center justify-between">
              <h3 className="font-bold text-gray-800 flex items-center gap-2">
                <Clock size={18} className="text-red-500" />
                หมดอายุใน 7 วัน ({expiring7Days.length})
              </h3>
            </div>
            <div className="flex-1 overflow-y-auto max-h-80">
              {expiring7Days.length > 0 ? (
                <div className="divide-y divide-gray-50">
                  {expiring7Days.map(item => (
                    <div key={item.id} className="p-4 hover:bg-gray-50 transition-colors">
                      <div className="flex justify-between items-start mb-1">
                        <p className="font-medium text-gray-800 text-sm">{item.name}</p>
                        <span className="text-xs font-bold text-red-600">{item.expiryDate}</span>
                      </div>
                      <div className="flex justify-between items-center text-xs text-gray-500">
                        <span>{item.location}</span>
                        <div className="text-right">
                          <p>{item.quantity} {item.unit}</p>
                          {item.unitPrice && <p className="text-[10px] text-gray-400">฿{(item.unitPrice * item.quantity).toLocaleString()}</p>}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-8 text-center text-gray-400 text-sm">ไม่มีรายการ</div>
              )}
            </div>
          </div>

          {/* Next Month */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden flex flex-col">
            <div className="p-4 border-b border-gray-100 bg-orange-50/50 flex items-center justify-between">
              <h3 className="font-bold text-gray-800 flex items-center gap-2">
                <Calendar size={18} className="text-orange-500" />
                หมดอายุใน 30 วัน ({expiring30Days.length})
              </h3>
            </div>
            <div className="flex-1 overflow-y-auto max-h-80">
              {expiring30Days.length > 0 ? (
                <div className="divide-y divide-gray-50">
                  {expiring30Days.map(item => (
                    <div key={item.id} className="p-4 hover:bg-gray-50 transition-colors">
                      <div className="flex justify-between items-start mb-1">
                        <p className="font-medium text-gray-800 text-sm">{item.name}</p>
                        <span className="text-xs font-bold text-orange-600">{item.expiryDate}</span>
                      </div>
                      <div className="flex justify-between items-center text-xs text-gray-500">
                        <span>{item.location}</span>
                        <div className="text-right">
                          <p>{item.quantity} {item.unit}</p>
                          {item.unitPrice && <p className="text-[10px] text-gray-400">฿{(item.unitPrice * item.quantity).toLocaleString()}</p>}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-8 text-center text-gray-400 text-sm">ไม่มีรายการ</div>
              )}
            </div>
          </div>

          {/* Next 3 Months */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden flex flex-col">
            <div className="p-4 border-b border-gray-100 bg-yellow-50/50 flex items-center justify-between">
              <h3 className="font-bold text-gray-800 flex items-center gap-2">
                <CalendarDays size={18} className="text-yellow-600" />
                หมดอายุใน 90 วัน ({expiring90Days.length})
              </h3>
            </div>
            <div className="flex-1 overflow-y-auto max-h-80">
              {expiring90Days.length > 0 ? (
                <div className="divide-y divide-gray-50">
                  {expiring90Days.map(item => (
                    <div key={item.id} className="p-4 hover:bg-gray-50 transition-colors">
                      <div className="flex justify-between items-start mb-1">
                        <p className="font-medium text-gray-800 text-sm">{item.name}</p>
                        <span className="text-xs font-bold text-yellow-600">{item.expiryDate}</span>
                      </div>
                      <div className="flex justify-between items-center text-xs text-gray-500">
                        <span>{item.location}</span>
                        <div className="text-right">
                          <p>{item.quantity} {item.unit}</p>
                          {item.unitPrice && <p className="text-[10px] text-gray-400">฿{(item.unitPrice * item.quantity).toLocaleString()}</p>}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-8 text-center text-gray-400 text-sm">ไม่มีรายการ</div>
              )}
            </div>
          </div>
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
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">จำนวน {formData.checkFrequency === 'SetSterile' && <span className="text-blue-500 text-xs">(รวมอัตโนมัติ)</span>} *</label>
                  <input required type="number" min="0" value={formData.quantity} onChange={e => setFormData({...formData, quantity: Number(e.target.value)})} readOnly={formData.checkFrequency === 'SetSterile'} className={`w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 ${formData.checkFrequency === 'SetSterile' ? 'bg-gray-100 text-gray-500' : ''}`} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">จุดสั่งซื้อ</label>
                  <input type="number" min="0" value={formData.minQuantity || 0} onChange={e => setFormData({...formData, minQuantity: Number(e.target.value)})} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500" />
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
              <div className="grid grid-cols-1 gap-4">
                {formData.checkFrequency !== 'SetSterile' && (
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">วันหมดอายุ</label>
                    <input type="date" value={formData.expiryDate || ''} onChange={e => setFormData({...formData, expiryDate: e.target.value})} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500" />
                  </div>
                )}
              </div>

              {formData.checkFrequency === 'SetSterile' && (
                <div className="bg-blue-50 p-4 rounded-lg border border-blue-100">
                  <div className="flex justify-between items-center mb-2">
                    <label className="block text-sm font-bold text-blue-800">วันหมดอายุแต่ละ Lot (Set sterile)</label>
                    <button type="button" onClick={() => {
                      setFormData({...formData, expiryDates: [...(formData.expiryDates || []), { id: generateId(), date: '', quantity: 1 }]});
                    }} className="text-xs flex items-center gap-1 bg-white text-blue-600 px-2 py-1 rounded shadow-sm hover:bg-blue-50">
                      <Plus size={14} /> เพิ่ม Lot
                    </button>
                  </div>
                  {(!formData.expiryDates || formData.expiryDates.length === 0) && (
                    <div className="text-sm text-blue-500 text-center py-2">ยังไม่มีข้อมูลวันหมดอายุ กดปุ่มเพิ่ม Lot ด้านบน</div>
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
                        const total = newDates.reduce((sum, d) => sum + (d.quantity || 0), 0);
                        setFormData({...formData, expiryDates: newDates, quantity: total});
                      }} className="p-1.5 text-red-500 hover:bg-red-50 rounded mb-0.5">
                        <Trash2 size={18} />
                      </button>
                    </div>
                  ))}
                  <div className="text-xs text-blue-600 mt-2">* จำนวนรวมจะถูกคำนวณอัตโนมัติจาก Lot ทั้งหมด</div>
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

      <ConfirmModal
        isOpen={!!itemToDelete}
        title="ลบรายการสินค้า"
        message="คุณแน่ใจหรือไม่ว่าต้องการลบรายการนี้? ข้อมูลที่ถูกลบจะไม่สามารถกู้คืนได้"
        onConfirm={confirmDelete}
        onCancel={() => setItemToDelete(null)}
      />
    </div>
  );
};
