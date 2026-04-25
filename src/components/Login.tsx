import React, { useState, useEffect } from 'react';
import { Lock, ExternalLink, AlertTriangle } from 'lucide-react';
import { signInWithPopup } from 'firebase/auth';
import { auth, googleProvider, handleFirestoreError, OperationType } from '../utils/firebase';
import { doc, getDoc, setDoc, query, where, getDocs, collection, deleteDoc } from 'firebase/firestore';
import { db } from '../utils/firebase';
import { User } from '../types';

interface LoginProps {
  onLogin: (user: User) => void;
}

export const Login: React.FC<LoginProps> = ({ onLogin }) => {
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isInAppBrowser, setIsInAppBrowser] = useState(false);

  useEffect(() => {
    const checkInAppBrowser = () => {
      const ua = navigator.userAgent || navigator.vendor || (window as any).opera;
      // Common in-app browsers like LINE, Facebook, Instagram
      if ((ua.indexOf("FBAN") > -1) || (ua.indexOf("FBAV") > -1) || (ua.indexOf("Instagram") > -1) || (ua.indexOf("Line") > -1) || (ua.indexOf("LINE") > -1)) {
        setIsInAppBrowser(true);
      }
    };
    checkInAppBrowser();
  }, []);

  const handleGoogleLogin = async () => {

    setIsLoading(true);
    setError('');
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const user = result.user;
      
      // Check if user exists in Firestore by UID
      const userDocRef = doc(db, 'users', user.uid);
      let userData: User;
      
      try {
        const userDoc = await getDoc(userDocRef);
        
        if (userDoc.exists()) {
          userData = userDoc.data() as User;
          
          // Force upgrade the main account to admin if it got stuck as a normal user previously due to case mismatch
          if (userData.email.toLowerCase() === 'toyyeebah1987@gmail.com' && userData.role !== 'admin') {
             userData.role = 'admin';
             await setDoc(userDocRef, userData, { merge: true });
          }
        } else {
          // Check if an admin pre-created the user by email
          const usersRef = collection(db, 'users');
          const q = query(usersRef, where('email', '==', user.email));
          const querySnapshot = await getDocs(q);
          
          if (!querySnapshot.empty) {
            // Pre-registered! Grab it.
            const preRegDoc = querySnapshot.docs[0];
            const preRegData = preRegDoc.data() as User;
            
            userData = {
              ...preRegData,
              uid: user.uid // Ensure it uses the Google Auth UID
            };
            
            // Delete old placeholder doc, create the new definitive one
            await deleteDoc(doc(db, 'users', preRegDoc.id));
            await setDoc(userDocRef, userData);
          } else {
            // Completely new user!
            const isAdminEmail = user.email ? user.email.toLowerCase() === 'toyyeebah1987@gmail.com' : false;
            
            userData = {
              uid: user.uid,
              email: user.email || '',
              name: user.displayName || 'ผู้ใช้งาน',
              role: isAdminEmail ? 'admin' : 'user',
              createdAt: new Date().toISOString()
            };
            
            await setDoc(userDocRef, userData);
          }
        }
      } catch (dbError: any) {
        if (dbError.message?.includes('Quota exceeded') || dbError.code === 'resource-exhausted') {
          // Quota exceeded during login, use fallback user data
          const isAdminEmail = user.email ? user.email.toLowerCase() === 'toyyeebah1987@gmail.com' : false;
          userData = {
            uid: user.uid,
            email: user.email || '',
            name: user.displayName || 'ผู้ใช้งาน (ออฟไลน์)',
            role: isAdminEmail ? 'admin' : 'user',
            createdAt: new Date().toISOString()
          };
          localStorage.setItem('ais_quota_full', 'true');
        } else {
          throw dbError; // Re-throw if it wasn't a quota error
        }
      }
      
      onLogin(userData!);
    } catch (err: any) {
      console.error(err);
      setError('ไม่สามารถเข้าสู่ระบบด้วย Google ได้: ' + (err.message || ''));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center p-4">
      <div className="bg-white p-8 rounded-3xl shadow-2xl w-full max-w-md border border-gray-100 relative overflow-hidden">
        <div className="absolute top-0 left-0 w-full h-2 bg-gradient-to-r from-blue-600 to-indigo-600"></div>
        <div className="text-center mb-10 mt-4">
          <div className="bg-gradient-to-br from-blue-600 to-indigo-700 text-white p-4 rounded-2xl inline-block mb-6 shadow-lg transform -rotate-3">
            <Lock size={36} />
          </div>
          <h1 className="text-3xl font-black text-gray-900 tracking-tight mb-2">
            THEPHA SMART CHECK
          </h1>
          <div className="flex items-center justify-center gap-2 mb-2">
            <span className="text-xl font-bold text-gray-700">EXPIRE DATE</span>
            <span className="bg-gradient-to-r from-blue-600 to-indigo-600 text-white px-2 py-0.5 rounded-md text-sm font-black italic shadow-sm">PRO</span>
          </div>
          <p className="text-gray-500 mt-4 font-medium">ระบบจัดการคลังห้องผ่าตัด</p>
        </div>

        {error && (
          <div className="bg-red-50 text-red-600 p-4 rounded-xl text-sm mb-6 text-center border border-red-100 font-medium">
            {error}
          </div>
        )}

        {isInAppBrowser ? (
          <div className="bg-amber-50 text-amber-800 p-6 rounded-2xl text-center border-2 border-amber-200 mb-6 flex flex-col items-center">
            <AlertTriangle size={48} className="text-amber-500 mb-4" />
            <h3 className="text-lg font-bold mb-2">ไม่สามารถเข้าสู่ระบบในแอปนี้ได้</h3>
            <p className="text-sm mb-4">
              โปรดแตะปุ่ม <b>...</b> หรือเมนูด้านมุมขวาบนของหน้าจอ แล้วเลือก <b>"เปิดในเบราว์เซอร์เริ่มต้น"</b>, <b>"Open in Safari"</b> หรือ <b>"เปิดในเบราว์เซอร์อื่น"</b> เพื่อลงชื่อเข้าใช้ด้วย Google
            </p>
            <a 
              href={window.location.href + (window.location.href.includes('?') ? '&' : '?') + 'openExternalBrowser=1'}
              target="_blank"
              rel="noopener noreferrer"
              className="flex gap-2 text-sm bg-white px-4 py-3 rounded-xl border border-amber-200 items-center text-amber-700 font-bold w-full justify-center shadow-sm hover:bg-amber-100 transition-colors cursor-pointer"
            >
              <ExternalLink size={18} />
              ลองเปิดในเบราว์เซอร์เริ่มต้น
            </a>
            <button 
              onClick={() => {
                navigator.clipboard.writeText(window.location.href);
                alert('คัดลอกลิงก์เรียบร้อยแล้ว นำไปวางใน Chrome หรือ Safari ได้เลย');
              }}
              className="mt-3 text-sm text-gray-500 font-medium underline hover:text-gray-700"
            >
              คัดลอกลิงก์
            </button>
          </div>
        ) : (
          <button
            onClick={handleGoogleLogin}
            disabled={isLoading}
            className="w-full flex items-center justify-center gap-3 bg-white border-2 border-gray-200 text-gray-700 py-3.5 px-4 rounded-xl font-bold hover:bg-gray-50 hover:border-gray-300 transition-all disabled:opacity-50 shadow-sm hover:shadow-md"
          >
            <svg className="w-5 h-5" viewBox="0 0 24 24">
              <path
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                fill="#4285F4"
              />
              <path
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                fill="#34A853"
              />
              <path
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                fill="#FBBC05"
              />
              <path
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                fill="#EA4335"
              />
            </svg>
            {isLoading ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบด้วย Google'}
          </button>
        )}
      </div>
    </div>
  );
};
