import React, { ErrorInfo } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<Props, State> {
  public state: State = {
    hasError: false,
    errorMessage: ''
  };

  public static getDerivedStateFromError(error: Error): State {
    let errorMessage = error.message;
    try {
      const parsed = JSON.parse(error.message);
      if (parsed.error) errorMessage = parsed.error;
    } catch (e) {
      // Not a JSON error
    }
    return { hasError: true, errorMessage };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error:', error, errorInfo);
  }

  private handleReset = () => {
    window.location.reload();
  };

  public render() {
    const { state, props } = this as any;
    
    if (state.hasError) {
      const isQuotaExceeded = (state.errorMessage || '').includes('โควตา') || (state.errorMessage || '').includes('Quota');

      return (
        <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
          <div className="bg-white p-8 rounded-3xl shadow-2xl w-full max-w-md border border-gray-100 text-center">
            <div className="bg-red-50 text-red-600 p-4 rounded-2xl inline-block mb-6 shadow-sm">
              <AlertTriangle size={48} />
            </div>
            <h1 className="text-2xl font-bold text-gray-900 mb-4">
              {isQuotaExceeded ? 'ขออภัย โควตาเต็ม' : 'เกิดข้อผิดพลาดบางอย่าง'}
            </h1>
            <p className="text-gray-600 mb-8 leading-relaxed">
              {state.errorMessage || 'ระบบขัดข้องชั่วคราว โปรดลองใหม่อีกครั้งในภายหลัง'}
            </p>
            <button
              onClick={(this as any).handleReset}
              className="w-full flex items-center justify-center gap-2 bg-gradient-to-r from-blue-600 to-indigo-600 text-white py-3 px-6 rounded-xl font-bold shadow-lg hover:shadow-xl transition-all active:scale-95"
            >
              <RefreshCw size={20} />
              โหลดหน้าใหม่
            </button>
            
            {isQuotaExceeded && (
              <p className="mt-6 text-xs text-gray-400">
                หมายเหตุ: โควตาของระบบใช้งานฟรีมีจำกัดต่อวัน <br/>ระบบจะรีเซ็ตและใช้งานได้ปกติในวันพรุ่งนี้
              </p>
            )}
          </div>
        </div>
      );
    }

    return props.children;
  }
}
