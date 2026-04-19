export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: 'patient' | 'doctor';
  patientCode?: string;
  fcmToken?: string;
}

export interface Hospital {
  id: string;
  name: string;
  location: string;
  address: string;
  contact: string;
  imageUrl: string;
}

export interface Doctor {
  id: string;
  name: string;
  specialty: string;
  hospitalId: string;
  hospitalName?: string;
  bio: string;
  imageUrl: string;
  availability: Record<string, string[]>;
  rating: number;
  reviewCount: number;
}

export interface Appointment {
  id: string;
  patientId: string;
  doctorId: string;
  hospitalId: string;
  date: string;
  time: string;
  status: 'pending' | 'confirmed' | 'cancelled' | 'completed';
  createdAt: any;
}

export interface Feedback {
  id: string;
  appointmentId: string;
  patientId: string;
  doctorId: string;
  rating: number;
  comment: string;
  createdAt: any;
}
