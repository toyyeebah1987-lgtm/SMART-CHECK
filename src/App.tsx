import React, { useState, useEffect } from 'react';
import { Item, CheckHistory as CheckHistoryType, User } from './types';
import { Dashboard } from './components/Dashboard';
import { Inventory } from './components/Inventory';
import { CheckHistory } from './components/CheckHistory';
import { Login } from './components/Login';
import { Checklist } from './components/Checklist';
import { UserManagement } from './components/UserManagement';
import { Settings } from './components/Settings';
import { Activity, LayoutDashboard, PackageSearch, History, ClipboardCheck, LogOut, Users, Settings as SettingsIcon, WifiOff, CloudUpload, Calendar, Share2, Copy, X } from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType, getGlobalQuotaFull, setGlobalQuotaFull } from './utils/firebase';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { collection, onSnapshot, doc, getDoc, setDoc, addDoc, deleteDoc, query, orderBy, limit } from 'firebase/firestore';
import { AppConfig } from './types';
import { QRCodeSVG } from 'qrcode.react';

export default function App() {
  const [items, setItems] = useState<Item[]>(() => {
    const cached = localStorage.getItem('cached_items');
    return cached ? JSON.parse(cached) : [];
  });
  const [history, setHistory] = useState<CheckHistoryType[]>(() => {
    const cached = localStorage.getItem('cached_history');
    return cached ? JSON.parse(cached) : [];
  });
  const [activeTab, setActiveTab] = useState<'dashboard' | 'checklist' | 'checklist-monthly' | 'inventory' | 'history' | 'users' | 'settings'>(() => {
    const saved = localStorage.getItem('active_tab');
    return (saved as any) || 'dashboard';
  });
  const [isLoaded, setIsLoaded] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [isQuotaFull, setIsQuotaFull] = useState(() => {
    return localStorage.getItem('ais_quota_full') === 'true' || getGlobalQuotaFull();
  });
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(localStorage.getItem('last_sync_time'));

  // Sync state with global quota status
  useEffect(() => {
    setGlobalQuotaFull(isQuotaFull);
    localStorage.setItem('ais_quota_full', isQuotaFull.toString());
  }, [isQuotaFull]);
  const [offlineChanges, setOfflineChanges] = useState<{items: Item[], history: CheckHistoryType[]}>({ items: [], history: [] });
  const [showShareModal, setShowShareModal] = useState(false);
  const [config, setConfig] = useState<AppConfig>(() => {
    const cached = localStorage.getItem('cached_config');
    return cached ? JSON.parse(cached) : {
      categories: ['ยา', 'ครุภัณฑ์', 'วัสดุสิ้นเปลือง', 'อื่นๆ']
    };
  });

  // Track active tab
  useEffect(() => {
    localStorage.setItem('active_tab', activeTab);
  }, [activeTab]);

  // Load offline changes on mount
  useEffect(() => {
    const saved = localStorage.getItem('offline_changes');
    if (saved) {
      setOfflineChanges(JSON.parse(saved));
    }
  }, []);

  // Save offline changes whenever they change
  useEffect(() => {
    localStorage.setItem('offline_changes', JSON.stringify(offlineChanges));
  }, [offlineChanges]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      try {
        if (user) {
          // Try to get from cache first for immediate UI
          const cachedUser = localStorage.getItem(`user_profile_${user.uid}`);
          if (cachedUser) {
            setCurrentUser(JSON.parse(cachedUser));
          }

          const userDocRef = doc(db, 'users', user.uid);
          const userDoc = await getDoc(userDocRef);
          
          if (userDoc.exists()) {
            let userData = userDoc.data() as User;
            
            // Force upgrade to admin if it got stuck as a 'user'
            if (user.email && user.email.toLowerCase() === 'toyyeebah1987@gmail.com' && userData.role !== 'admin') {
               userData.role = 'admin';
               setDoc(userDocRef, userData, { merge: true }).catch(console.error);
            }
            
            setCurrentUser(userData);
            localStorage.setItem(`user_profile_${user.uid}`, JSON.stringify(userData));
          } else {
            // New user! 
            const isAdminEmail = user.email ? user.email.toLowerCase() === 'toyyeebah1987@gmail.com' : false;
            const newUser: User = {
              uid: user.uid,
              email: user.email || '',
              name: user.displayName || 'ผู้ใช้งาน',
              role: isAdminEmail ? 'admin' : 'user',
              createdAt: new Date().toISOString()
            };
            
            setCurrentUser(newUser);
            localStorage.setItem(`user_profile_${user.uid}`, JSON.stringify(newUser));

            // Try to create in firestore but don't wait/block on it
            setDoc(userDocRef, newUser).catch(err => {
              console.error("Failed to auto-create user doc:", err);
            });
          }
          setIsQuotaFull(false);
        } else {
          setCurrentUser(null);
        }
      } catch (error: any) {
        if (error.message?.includes('Quota exceeded') || error.code === 'resource-exhausted') {
          setIsQuotaFull(true);
        } else {
          console.error("Error in auth state change:", error);
        }

        // Fallback for user if we have auth but can't reach DB
        if (auth.currentUser && !currentUser) {
          const u = auth.currentUser;
          const fallback: User = {
            uid: u.uid,
            email: u.email || '',
            name: u.displayName || 'ผู้ใช้งาน (ฉุกเฉิน)',
            role: (u.email && u.email.toLowerCase() === 'toyyeebah1987@gmail.com') ? 'admin' : 'user',
            createdAt: new Date().toISOString()
          };
          setCurrentUser(fallback);
        }
      } finally {
        setIsAuthReady(true);
      }
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!isAuthReady || !currentUser || isQuotaFull) {
      if (isQuotaFull) setIsLoaded(true); // Allow UI to show cached data even if we don't start listeners
      return;
    }

    const unsubItems = onSnapshot(collection(db, 'items'), (snapshot) => {
      const itemsData: Item[] = [];
      snapshot.forEach((doc) => {
        itemsData.push(doc.data() as Item);
      });
      const now = new Date().toISOString();
      setItems(itemsData);
      localStorage.setItem('cached_items', JSON.stringify(itemsData));
      setLastSyncTime(now);
      localStorage.setItem('last_sync_time', now);
      setIsQuotaFull(false);
    }, (error: any) => {
      if (error.message.includes('Quota exceeded') || error.code === 'resource-exhausted') {
        setIsQuotaFull(true);
        unsubItems(); // Stop listener to stop SDK internal retries/logs
      } else {
        handleFirestoreError(error, OperationType.GET, 'items');
      }
    });

    const historyQuery = query(collection(db, 'history'), orderBy('date', 'desc'), limit(500));
    const unsubHistory = onSnapshot(historyQuery, (snapshot) => {
      const historyData: CheckHistoryType[] = [];
      snapshot.forEach((doc) => {
        historyData.push(doc.data() as CheckHistoryType);
      });
      const now = new Date().toISOString();
      setHistory(historyData);
      localStorage.setItem('cached_history', JSON.stringify(historyData));
      setLastSyncTime(now);
      localStorage.setItem('last_sync_time', now);
      setIsLoaded(true);
      setIsQuotaFull(false);
    }, (error: any) => {
      if (error.message.includes('Quota exceeded') || error.code === 'resource-exhausted') {
        setIsQuotaFull(true);
        setIsLoaded(true); // Allow rendering even if empty
        unsubHistory(); // Stop listener
      } else {
        handleFirestoreError(error, OperationType.GET, 'history');
      }
    });

    const unsubConfig = onSnapshot(doc(db, 'config', 'app'), (doc) => {
      if (doc.exists()) {
        const configData = doc.data() as AppConfig;
        setConfig(configData);
        localStorage.setItem('cached_config', JSON.stringify(configData));
      }
    }, (error: any) => {
      if (error.message.includes('Quota exceeded') || error.code === 'resource-exhausted') {
        setIsQuotaFull(true);
        unsubConfig(); // Stop listener
      } else {
        handleFirestoreError(error, OperationType.GET, 'config/app');
      }
    });

    return () => {
      unsubItems();
      unsubHistory();
      unsubConfig();
    };
  }, [isAuthReady, currentUser, isQuotaFull]);

  const handleAddHistory = async (newHistory: CheckHistoryType) => {
    try {
      if (isQuotaFull) throw new Error('Quota exceeded');
      await setDoc(doc(db, 'history', newHistory.id), newHistory);
    } catch (error: any) {
      if (error.message.includes('Quota exceeded') || error.code === 'resource-exhausted') {
        setIsQuotaFull(true);
        // Save to offline buffer
        setOfflineChanges(prev => {
          const updated = {
            ...prev,
            history: [...prev.history, newHistory]
          };
          return updated;
        });
        const updatedHistory = [newHistory, ...history];
        setHistory(updatedHistory);
        localStorage.setItem('cached_history', JSON.stringify(updatedHistory));
      } else {
        handleFirestoreError(error, OperationType.CREATE, 'history');
      }
    }
  };

  const handleDiscardOfflineChanges = () => {
    if (window.confirm('คุณแน่ใจหรือไม่ว่าต้องการ "ลบข้อมูลที่ค้างอยู่" ทั้งหมด? ข้อมูลที่คุณบันทึกในช่วงที่โควตาเต็มจะหายไปและไม่ถูกบันทึกลงฐานข้อมูล')) {
      setOfflineChanges({ items: [], history: [] });
      localStorage.removeItem('offline_changes');
      alert('ล้างข้อมูลเรียบร้อยแล้ว');
      
      // If quota is full, we still stay in offline mode, but without pending items
      if (!isQuotaFull) {
        setIsQuotaFull(false);
      }
    }
  };

  const handleSyncOffline = async () => {
    if (!offlineChanges.items.length && !offlineChanges.history.length) {
      // If no offline changes, just refresh connection status
      setIsQuotaFull(false);
      localStorage.setItem('ais_quota_full', 'false');
      setTimeout(() => {
        window.location.reload();
      }, 100);
      return;
    }
    
    let successCount = 0;
    try {
      // Sync items
      for (const item of offlineChanges.items) {
        await setDoc(doc(db, 'items', item.id), item);
        successCount++;
      }
      // Sync history
      for (const h of offlineChanges.history) {
        await setDoc(doc(db, 'history', h.id), h);
        successCount++;
      }
      
      const now = new Date().toISOString();
      setLastSyncTime(now);
      localStorage.setItem('last_sync_time', now);
      
      // Clear buffer on success
      setOfflineChanges({ items: [], history: [] });
      setIsQuotaFull(false);
      alert('ซิงค์ข้อมูลสำเร็จ ' + successCount + ' รายการ');
    } catch (error: any) {
      if (error.message.includes('Quota exceeded') || error.code === 'resource-exhausted') {
        alert('โควตายังไม่รีเซ็ต ซิงค์สำเร็จเพียง ' + successCount + ' รายการ\nกรุณาลองใหม่วันพรุ่งนี้');
      } else {
        console.error('Sync error:', error);
      }
    }
  };

  const handleDeleteHistory = async (id: string) => {
    try {
      if (isQuotaFull) throw new Error('Quota exceeded');
      await deleteDoc(doc(db, 'history', id));
    } catch (error: any) {
      if (error.message.includes('Quota exceeded') || error.code === 'resource-exhausted') {
        setIsQuotaFull(true);
        // Just remove from local UI for now, sync won't handle deletes easily but it's okay for now
        setHistory(prev => prev.filter(h => h.id !== id));
      } else {
        handleFirestoreError(error, OperationType.DELETE, `history/${id}`);
      }
    }
  };

  const handleUpdateItem = async (updatedItems: Item[]) => {
    // Immediate local update for UI responsiveness
    setItems(updatedItems);
    localStorage.setItem('cached_items', JSON.stringify(updatedItems));

    if (isQuotaFull) {
      // Save items that changed to offline buffer
      setOfflineChanges(prev => {
        const newItems = [...prev.items];
        updatedItems.forEach(item => {
          const idx = newItems.findIndex(i => i.id === item.id);
          if (idx > -1) newItems[idx] = item;
          else newItems.push(item);
        });
        return { ...prev, items: newItems };
      });
      return;
    }

    // Find items that need updating in Firestore
    for (const item of updatedItems) {
      const existingItem = items.find(i => i.id === item.id);
      if (!existingItem || JSON.stringify(existingItem) !== JSON.stringify(item)) {
        try {
          await setDoc(doc(db, 'items', item.id), item);
        } catch (error: any) {
          if (error.message.includes('Quota exceeded') || error.code === 'resource-exhausted') {
            setIsQuotaFull(true);
            setOfflineChanges(prev => ({
              ...prev,
              items: [...prev.items, item]
            }));
          } else {
            handleFirestoreError(error, OperationType.WRITE, `items/${item.id}`);
          }
        }
      }
    }
    
    // Handle deletions
    const updatedIds = updatedItems.map(i => i.id);
    const deletedItems = items.filter(i => !updatedIds.includes(i.id));
    for (const item of deletedItems) {
      try {
        await deleteDoc(doc(db, 'items', item.id));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, `items/${item.id}`);
      }
    }
  };

  const handleLogin = (user: User) => {
    setCurrentUser(user);
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      setCurrentUser(null);
      setActiveTab('dashboard');
    } catch (error) {
      console.error("Error signing out:", error);
    }
  };

  if (!isAuthReady) {
    return <div className="min-h-screen flex items-center justify-center bg-gray-50">กำลังโหลด...</div>;
  }

  if (!currentUser) {
    return <Login onLogin={handleLogin} />;
  }

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 font-sans selection:bg-blue-100">
      {/* Header */}
      <header className="bg-white/80 backdrop-blur-md sticky top-0 z-40 border-b border-gray-100 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 sm:h-20 flex items-center justify-between">
          <div className="flex items-center gap-2 sm:gap-4">
            <div className="p-2 sm:p-2.5 bg-gradient-to-br from-blue-600 to-indigo-700 text-white rounded-xl sm:rounded-2xl shadow-lg shadow-blue-200">
              <Activity size={24} className="sm:w-7 sm:h-7" />
            </div>
            <div>
              <h1 className="text-sm sm:text-xl font-black text-gray-900 tracking-tight leading-none">THEPHA SMART CHECK</h1>
              <div className="flex items-center gap-1.5 mt-1 sm:mt-1.5">
                <span className="text-[9px] sm:text-[11px] font-bold text-blue-600 uppercase tracking-widest">EXPIRE DATE & STOCK</span>
                <span className="bg-blue-600 text-white text-[8px] sm:text-[10px] px-1.5 py-0.5 rounded-full font-black shadow-sm">PRO</span>
              </div>
            </div>
          </div>
          
          <div className="flex items-center gap-2 sm:gap-6">
            <div className="hidden sm:flex flex-col items-end">
              <span className="text-xs font-bold text-gray-400 uppercase tracking-wider">ผู้ใช้งาน</span>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-gray-800">{currentUser.name}</span>
                <span className="px-2 py-0.5 bg-blue-50 text-blue-600 rounded-md text-[10px] font-black tracking-wider border border-blue-100 uppercase">
                  {currentUser.role === 'admin' ? 'ผู้ดูแลระบบ' : currentUser.role === 'viewer' ? 'ผู้ดูข้อมูล' : 'ผู้ใช้งานทั่วไป'}
                </span>
              </div>
            </div>
            
            <button
              onClick={() => setShowShareModal(true)}
              className="flex items-center gap-2 px-3 py-2 text-sm font-bold text-blue-700 bg-blue-50 rounded-xl hover:bg-blue-100 transition-all active:scale-95 border border-blue-100"
            >
              <Share2 size={16} /> <span className="hidden sm:inline">แชร์แอพ</span>
            </button>

            <button 
              onClick={handleLogout}
              className="flex items-center gap-2 px-3 py-2 text-sm font-bold text-red-600 bg-red-50 rounded-xl hover:bg-red-100 transition-all active:scale-95 border border-red-100"
            >
              <LogOut size={16} /> <span className="hidden sm:inline">ออกจากระบบ</span>
            </button>
          </div>
        </div>
      </header>
      
      {/* Share Modal */}
      {showShareModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl p-6 xs:p-8 w-full max-w-sm shadow-2xl relative">
            <button 
              onClick={() => setShowShareModal(false)}
              className="absolute top-4 right-4 p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-full transition-colors"
            >
              <X size={20} />
            </button>
            <h2 className="text-xl font-black text-gray-900 mb-6 text-center">สแกน QR Code เข้าใช้งาน</h2>
            <div className="flex justify-center mb-6 bg-white p-4 rounded-xl border-2 border-gray-100">
              <QRCodeSVG 
                value={window.location.href.replace('ais-dev-', 'ais-pre-')} 
                size={200} 
                level="H" 
                includeMargin={true} 
              />
            </div>
            <p className="text-sm text-gray-500 mb-4 text-center">หรือคัดลอกลิงก์ด้านล่าง</p>
            <div className="flex items-center gap-2">
              <input 
                type="text" 
                readOnly 
                value={window.location.href.replace('ais-dev-', 'ais-pre-')} 
                className="flex-1 text-sm bg-gray-50 border border-gray-200 rounded-xl px-4 py-3 outline-none text-gray-600"
              />
              <button 
                onClick={() => {
                  navigator.clipboard.writeText(window.location.href.replace('ais-dev-', 'ais-pre-'));
                  alert('คัดลอกลิงก์เรียบร้อยแล้ว');
                }}
                className="p-3 bg-blue-600 text-white rounded-xl hover:bg-blue-700 active:scale-95 transition-all shadow-md shadow-blue-200"
              >
                <Copy size={20} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Offline Sync Status Bar */}
      {(isQuotaFull || offlineChanges.items.length > 0 || offlineChanges.history.length > 0) && (
        <div className="bg-gradient-to-r from-orange-600 to-amber-600 text-white px-4 py-3 flex flex-col sm:flex-row items-center justify-between gap-3 shadow-lg">
          <div className="flex items-center gap-3">
            <div className="bg-white/20 p-2 rounded-full">
              <WifiOff size={20} />
            </div>
            <div>
              <p className="font-bold text-sm sm:text-base flex items-center gap-2">
                โหมดออฟไลน์ (โควตาเต็ม): กำลังจดข้อมูลลงเครื่องชั่วคราว
              </p>
              {lastSyncTime && (
                <p className="text-[10px] opacity-90">
                  อัปเดตล่าสุดจากฐานข้อมูล: {new Date(lastSyncTime).toLocaleString('th-TH')}
                </p>
              )}
            </div>
            {offlineChanges.items.length + offlineChanges.history.length > 0 && (
              <span className="bg-white text-orange-600 px-3 py-1 rounded-full text-xs font-black shadow-sm animate-bounce">
                {offlineChanges.items.length + offlineChanges.history.length} รายการรอดำเนินการ
              </span>
            )}
          </div>
          <div className="flex gap-2">
            {(offlineChanges.items.length > 0 || offlineChanges.history.length > 0) && (
              <button 
                onClick={handleDiscardOfflineChanges}
                className="flex items-center gap-2 bg-white/20 text-white hover:bg-white/30 px-4 py-2 rounded-xl text-xs font-bold transition-all border border-white/30"
              >
                ล้างข้อมูลค้าง
              </button>
            )}
            <button 
              onClick={handleSyncOffline}
              className="flex items-center gap-2 bg-white text-orange-700 px-5 py-2 rounded-xl text-sm font-black hover:bg-orange-50 transition-all active:scale-95 shadow-md"
            >
              <CloudUpload size={18} />
              {offlineChanges.items.length + offlineChanges.history.length > 0 ? 'ซิงค์ข้อมูล (SYNC NOW)' : 'ลองเชื่อมต่อใหม่'}
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-8">
        
        {/* Navigation Tabs - Scrollable on Mobile */}
        <div className="overflow-x-auto pb-4 scrollbar-hide">
          <div className="flex flex-nowrap gap-2 bg-white p-1.5 rounded-2xl w-max sm:w-fit shadow-sm border border-gray-100 min-w-full sm:min-w-0">
            <button
              onClick={() => setActiveTab('dashboard')}
              className={`flex items-center gap-2 px-4 sm:px-5 py-2 sm:py-2.5 text-xs sm:text-sm font-bold rounded-xl transition-all duration-200 whitespace-nowrap ${
                activeTab === 'dashboard' 
                  ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md transform scale-105' 
                  : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'
              }`}
            >
              <LayoutDashboard size={18} /> หน้าหลัก
            </button>
            <button
              onClick={() => setActiveTab('checklist')}
              className={`flex items-center gap-2 px-4 sm:px-5 py-2 sm:py-2.5 text-xs sm:text-sm font-bold rounded-xl transition-all duration-200 whitespace-nowrap ${
                activeTab === 'checklist' 
                  ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md transform scale-105' 
                  : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'
              }`}
            >
              <ClipboardCheck size={18} /> เวรเช้า/บ่าย/ดึก
            </button>
            <button
              onClick={() => setActiveTab('checklist-monthly')}
              className={`flex items-center gap-2 px-4 sm:px-5 py-2 sm:py-2.5 text-xs sm:text-sm font-bold rounded-xl transition-all duration-200 whitespace-nowrap ${
                activeTab === 'checklist-monthly' 
                  ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md transform scale-105' 
                  : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'
              }`}
            >
              <Calendar size={18} /> ประจำเดือน
            </button>
            <button
              onClick={() => setActiveTab('inventory')}
              className={`flex items-center gap-2 px-4 sm:px-5 py-2 sm:py-2.5 text-xs sm:text-sm font-bold rounded-xl transition-all duration-200 whitespace-nowrap ${
                activeTab === 'inventory' 
                  ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md transform scale-105' 
                  : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'
              }`}
            >
              <PackageSearch size={18} /> คลังสินค้า
            </button>
            <button
              onClick={() => setActiveTab('history')}
              className={`flex items-center gap-2 px-4 sm:px-5 py-2 sm:py-2.5 text-xs sm:text-sm font-bold rounded-xl transition-all duration-200 whitespace-nowrap ${
                activeTab === 'history' 
                  ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md transform scale-105' 
                  : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'
              }`}
            >
              <History size={18} /> ประวัติ
            </button>
            
            {currentUser.role === 'admin' && (
              <>
                <button
                  onClick={() => setActiveTab('users')}
                  className={`flex items-center gap-2 px-4 sm:px-5 py-2 sm:py-2.5 text-xs sm:text-sm font-bold rounded-xl transition-all duration-200 whitespace-nowrap ${
                    activeTab === 'users' 
                      ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md transform scale-105' 
                      : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'
                  }`}
                >
                  <Users size={18} /> ผู้ใช้
                </button>
                <button
                  onClick={() => setActiveTab('settings')}
                  className={`flex items-center gap-2 px-4 sm:px-5 py-2 sm:py-2.5 text-xs sm:text-sm font-bold rounded-xl transition-all duration-200 whitespace-nowrap ${
                    activeTab === 'settings' 
                      ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md transform scale-105' 
                      : 'text-gray-500 hover:text-gray-900 hover:bg-gray-50'
                  }`}
                >
                  <SettingsIcon size={18} /> ตั้งค่า
                </button>
              </>
            )}
          </div>
        </div>

        {/* Tab Content */}
        <div className="animate-in fade-in duration-300">
          {activeTab === 'dashboard' && <Dashboard items={items} setItems={handleUpdateItem} isAdmin={currentUser.role === 'admin'} config={config} isQuotaFull={isQuotaFull} />}
          {activeTab === 'checklist' && (
            <Checklist 
              items={items} 
              setItems={handleUpdateItem} 
              addHistory={handleAddHistory}
              currentUser={currentUser}
              config={config}
              isAdmin={currentUser.role === 'admin'}
              mode="shift"
            />
          )}
          {activeTab === 'checklist-monthly' && (
            <Checklist 
              items={items} 
              setItems={handleUpdateItem} 
              addHistory={handleAddHistory}
              currentUser={currentUser}
              config={config}
              isAdmin={currentUser.role === 'admin'}
              mode="monthly"
            />
          )}
          {activeTab === 'inventory' && (
            <Inventory 
              items={items} 
              setItems={handleUpdateItem} 
              addHistory={handleAddHistory} 
              config={config}
              isAdmin={currentUser.role === 'admin'}
              currentUser={currentUser}
            />
          )}
          {activeTab === 'history' && (
            <CheckHistory 
              history={history} 
              items={items} 
              config={config} 
              onDeleteHistory={handleDeleteHistory}
              isAdmin={currentUser.role === 'admin'}
              currentUser={currentUser}
            />
          )}
          {activeTab === 'users' && currentUser.role === 'admin' && <UserManagement isQuotaFull={isQuotaFull} />}
          {activeTab === 'settings' && currentUser.role === 'admin' && <Settings config={config} />}
        </div>

      </main>
    </div>
  );
}
