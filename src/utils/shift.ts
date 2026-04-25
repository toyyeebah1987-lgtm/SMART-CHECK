import { Shift } from '../types';

export const getCurrentShift = (): Shift => {
  const hour = new Date().getHours();
  if (hour >= 8 && hour < 16) return 'เช้า';
  if (hour >= 16 && hour <= 23) return 'บ่าย';
  return 'ดึก';
};
