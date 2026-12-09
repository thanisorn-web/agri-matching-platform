/** ข้อมูลสมัครสมาชิกตัวอย่างที่ใช้ร่วมกันในเทสต์ (ไม่มีเทสต์ในไฟล์นี้) */

export const FARMER = {
  role: 'farmer', fullName: 'สมชาย ใจดี', groupName: 'วิสาหกิจชุมชนกล้วยบางกระทุ่ม',
  phone: '081-234-5678', password: 'kluay2026', password2: 'kluay2026', consent: true,
  district: 'บางกระทุ่ม', province: 'พิษณุโลก', product: 'maliong', areaRai: '12',
  gap: true, gapCertNo: 'GAP-65-0001', lat: '16.57', lon: '100.30'
};

export const BUSINESS = {
  role: 'business', companyName: 'จิราพร กล้วยตาก', businessType: 'processor',
  juristicId: '0105536000313', contactName: 'จิราพร', phone: '0899999999', email: 'Buy@Example.com',
  password: 'banana123', consent: true, district: 'บางกระทุ่ม', province: 'พิษณุโลก',
  products: ['maliong'], monthlyDemandTons: '100', maxPrice: '8', requireGap: false
};
