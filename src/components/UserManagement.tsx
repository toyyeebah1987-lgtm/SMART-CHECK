import React, { useState, useEffect } from 'react';
import { User, Role } from '../types';
import { Shield, User as UserIcon, Save, X, Trash2, Plus } from 'lucide-react';
import { collection, onSnapshot, doc, updateDoc, deleteDoc, setDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType, getGlobalQuotaFull } from '../utils/firebase';
import { ConfirmModal } from './ConfirmModal';
import { generateId } from '../utils/storage';

interface UserManagementProps {
  isQuotaFull?: boolean;
}

export const UserManagement: React.FC<UserManagementProps> = ({ isQuotaFull }) => {
  const [users, setUsers] = useState<User[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedRole, setSelectedRole] = useState<Role>('user');
  const [selectedName, setSelectedName] = useState<string>('');
  const [userToDelete, setUserToDelete] = useState<string | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [newUserData, setNewUserData] = useState({ name: '', email: '', role: 'user' as Role });

  useEffect(() => {
    if (isQuotaFull || getGlobalQuotaFull()) return;

    const unsubscribe = onSnapshot(collection(db, 'users'), (snapshot) => {
      const usersData: User[] = [];
      snapshot.forEach((doc) => {
        usersData.push(doc.data() as User);
      });
      setUsers(usersData);
    }, (error: any) => {
      if (error.message?.includes('Quota exceeded') || error.code === 'resource-exhausted') {
        console.warn('User list fetch failed due to quota - stopping listener');
        unsubscribe(); // Stop background retries
      } else {
        handleFirestoreError(error, OperationType.GET, 'users');
      }
    });
 
     return () => unsubscribe();
   }, [isQuotaFull]);

  const handleEdit = (user: User) => {
    setEditingId(user.uid);
    setSelectedRole(user.role);
    setSelectedName(user.name);
  };

  const handleSaveRole = async (uid: string) => {
    try {
      await updateDoc(doc(db, 'users', uid), {
        role: selectedRole,
        name: selectedName
      });
      setEditingId(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
    }
  };

  const handleDelete = (uid: string) => {
    setUserToDelete(uid);
  };

  const confirmDelete = async () => {
    if (userToDelete) {
      try {
        await deleteDoc(doc(db, 'users', userToDelete));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, `users/${userToDelete}`);
      } finally {
        setUserToDelete(null);
      }
    }
  };

  const cancelEdit = () => {
    setEditingId(null);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const newUid = generateId(); // Temporary ID until they sign in with Google
      await setDoc(doc(db, 'users', newUid), {
        uid: newUid,
        email: newUserData.email.toLowerCase().trim(),
        name: newUserData.name,
        role: newUserData.role,
        createdAt: new Date().toISOString()
      });
      setIsAddModalOpen(false);
      setNewUserData({ name: '', email: '', role: 'user' });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'users');
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl shadow-md border border-gray-100 overflow-hidden">
        <div className="p-4 sm:p-6 border-b border-gray-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-gradient-to-r from-white to-blue-50/50">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-blue-100/50 text-blue-600 rounded-lg shrink-0">
              <Shield size={20} />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-bold text-gray-800 tracking-tight leading-tight uppercase">จัดการผู้ใช้งานระบบ</h2>
              <p className="text-[10px] sm:text-xs font-medium text-gray-500 mt-0.5">ล็อคอินผ่าน Google Account เป็นหลัก</p>
            </div>
          </div>
          <button
            onClick={() => setIsAddModalOpen(true)}
            className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-700 text-white rounded-xl shadow-md hover:shadow-lg active:scale-95 transition-all font-bold text-sm whitespace-nowrap"
          >
            <Plus size={18} /> เพิ่มผู้ใช้ล่วงหน้า
          </button>
        </div>

        <div className="overflow-x-auto scrollbar-hide">
          <table className="w-full divide-y divide-gray-100 min-w-[600px]">
            <thead className="bg-gray-50/50">
              <tr>
                <th className="px-5 py-3 text-left text-[10px] font-black text-gray-400 uppercase tracking-widest w-12 text-center">#</th>
                <th className="px-5 py-3 text-left text-[10px] font-black text-gray-400 uppercase tracking-widest">ชื่อ-นามสกุล</th>
                <th className="px-5 py-3 text-left text-[10px] font-black text-gray-400 uppercase tracking-widest">Email</th>
                <th className="px-5 py-3 text-left text-[10px] font-black text-gray-400 uppercase tracking-widest">สิทธิ์</th>
                <th className="px-5 py-3 text-right text-[10px] font-black text-gray-400 uppercase tracking-widest">จัดการ</th>
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-200">
              {users.map((user, index) => (
                <tr key={user.uid} className="hover:bg-gray-50">
                  <td className="px-6 py-4 whitespace-nowrap text-center text-xs text-gray-400 font-mono">
                    {index + 1}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="flex items-center">
                      <div className="flex-shrink-0 h-8 w-8 bg-blue-100 rounded-full flex items-center justify-center text-blue-600">
                        <UserIcon size={16} />
                      </div>
                      <div className="ml-4">
                        {editingId === user.uid ? (
                          <input
                            type="text"
                            value={selectedName}
                            onChange={(e) => setSelectedName(e.target.value)}
                            className="px-2 py-1 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 w-full"
                          />
                        ) : (
                          <div className="text-sm font-medium text-gray-900">{user.name}</div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="text-sm text-gray-500">{user.email}</div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    {editingId === user.uid ? (
                      <select
                        value={selectedRole}
                        onChange={(e) => setSelectedRole(e.target.value as Role)}
                        className="px-2 py-1 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        <option value="user">ผู้ใช้งาน (User)</option>
                        <option value="viewer">ผู้ดูข้อมูล (Viewer)</option>
                        <option value="admin">ผู้ดูแลระบบ (Admin)</option>
                      </select>
                    ) : (
                      <span className={`px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${
                        user.role === 'admin' ? 'bg-purple-100 text-purple-800' : 
                        user.role === 'viewer' ? 'bg-blue-100 text-blue-800' :
                        'bg-green-100 text-green-800'
                      }`}>
                        {user.role === 'admin' ? 'Admin' : user.role === 'viewer' ? 'Viewer' : 'User'}
                      </span>
                    )}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                    {editingId === user.uid ? (
                      <div className="flex justify-end gap-2">
                        <button
                          onClick={() => handleSaveRole(user.uid)}
                          className="text-green-600 hover:text-green-900"
                          title="บันทึก"
                        >
                          <Save size={18} />
                        </button>
                        <button
                          onClick={cancelEdit}
                          className="text-gray-500 hover:text-gray-700"
                          title="ยกเลิก"
                        >
                          <X size={18} />
                        </button>
                      </div>
                    ) : (
                      <div className="flex justify-end gap-3">
                        <button
                          onClick={() => handleEdit(user)}
                          className="text-blue-600 hover:text-blue-900"
                          title="แก้ไขสิทธิ์"
                        >
                          <Shield size={18} />
                        </button>
                        <button
                          onClick={() => handleDelete(user.uid)}
                          className="text-red-600 hover:text-red-900"
                          title="ลบผู้ใช้งาน"
                        >
                          <Trash2 size={18} />
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <ConfirmModal
        isOpen={!!userToDelete}
        title="ลบผู้ใช้งาน"
        message="คุณแน่ใจหรือไม่ที่จะลบผู้ใช้งานนี้? (ผู้ใช้จะยังสามารถเข้าสู่ระบบด้วย Google ได้ แต่ข้อมูลสิทธิ์จะถูกลบ)"
        onConfirm={confirmDelete}
        onCancel={() => setUserToDelete(null)}
      />

      {isAddModalOpen && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="px-6 py-4 border-b border-gray-100 flex justify-between items-center bg-gray-50 flex-none">
              <h3 className="text-xl font-bold text-gray-800">เพิ่มผู้ใช้ล่วงหน้า</h3>
              <button 
                onClick={() => setIsAddModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 hover:bg-gray-200 p-1.5 rounded-lg transition-colors"
              >
                <X size={20} />
              </button>
            </div>
            <form onSubmit={handleCreateUser} className="p-6 space-y-4">
              <div className="bg-blue-50 text-blue-800 text-xs p-3 rounded-lg border border-blue-100 flex flex-col gap-1">
                <span className="font-semibold">ข้อมูลสำคัญ:</span>
                <span>ระบบจะตั้งสิทธิ์ล่วงหน้าให้ผู้ใช้ หากกรอกอีเมลมั่ว ผู้ใช้จะไม่สามารถล็อกอินเข้าถึงสิทธิ์นี้ได้ (ต้องใช้อีเมล Google เท่านั้น)</span>
              </div>
              
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">ชื่อ-นามสกุล *</label>
                <input 
                  required 
                  type="text" 
                  value={newUserData.name} 
                  onChange={e => setNewUserData({...newUserData, name: e.target.value})} 
                  placeholder="ตัวอย่าง: สมชาย ใจดี"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-shadow" 
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">อีเมล (Google Account) *</label>
                <input 
                  required 
                  type="email" 
                  value={newUserData.email} 
                  onChange={e => setNewUserData({...newUserData, email: e.target.value})} 
                  placeholder="ตัวอย่าง: somchai@gmail.com"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-shadow" 
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">สิทธิ์การใช้งาน *</label>
                <select
                  value={newUserData.role}
                  onChange={e => setNewUserData({...newUserData, role: e.target.value as Role})}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 transition-shadow"
                >
                  <option value="user">ผู้ใช้งาน (User)</option>
                  <option value="viewer">ผู้ดูข้อมูล (Viewer)</option>
                  <option value="admin">ผู้ดูแลระบบ (Admin)</option>
                </select>
              </div>

              <div className="pt-4 flex justify-end gap-2 border-t border-gray-100">
                <button 
                  type="button" 
                  onClick={() => setIsAddModalOpen(false)} 
                  className="px-4 py-2 text-gray-700 hover:bg-gray-100 rounded-xl transition-colors font-medium text-sm"
                >
                  ยกเลิก
                </button>
                <button 
                  type="submit" 
                  className="px-6 py-2 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition-all font-semibold text-sm shadow-md hover:shadow-lg active:scale-95"
                >
                  เพิ่มข้อมูลผู้ใช้
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
