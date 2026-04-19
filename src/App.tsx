/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import { 
  Plus, 
  Search, 
  MapPin, 
  Calendar, 
  Clock, 
  User, 
  LogOut, 
  MessageSquare, 
  Star, 
  X,
  Stethoscope,
  Hospital as HospitalIcon,
  ChevronRight,
  ShieldCheck,
  Bell,
  CreditCard,
  CheckCircle2
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  signInWithPopup, 
  GoogleAuthProvider, 
  onAuthStateChanged, 
  signOut,
  User as FirebaseUser
} from 'firebase/auth';
import { 
  collection, 
  query, 
  where, 
  getDocs, 
  addDoc, 
  updateDoc, 
  doc, 
  onSnapshot,
  setDoc,
  getDoc,
  serverTimestamp,
  orderBy
} from 'firebase/firestore';
import { auth, db } from './lib/firebase';
import { ai, MODELS } from './lib/gemini';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import Markdown from 'react-markdown';
import { format } from 'date-fns';
import { 
  Hospital, 
  Doctor, 
  Appointment, 
  UserProfile 
} from './types';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// --- Mock Data Generation ---
const generateMockData = () => {
  const towns = ['Rayulapalem', 'Rajahmundry', 'Amalapuram', 'Kakinada', 'Ravulapalem', 'Mandapeta', 'Ramachandrapuram', 'Peddapuram'];
  const specialties = ['General Medicine', 'Cardiology', 'Pediatrics', 'Orthopedics', 'Dermatology', 'Neurology', 'Gastroenterology', 'Ophthalmology', 'ENT', 'Gynecology'];
  const hospitalNames = ['Apollo', 'Care', 'City', 'Lifeline', 'Global', 'Surya', 'Prashanth', 'Konaseema', 'GSL', 'Seven Hills'];

  const hospitals: Hospital[] = [];
  const doctors: Doctor[] = [];

  for (let i = 1; i <= 200; i++) {
    const town = towns[i % towns.length];
    const name = `${hospitalNames[i % hospitalNames.length]} Hospital ${i}`;
    hospitals.push({
      id: `h${i}`,
      name: name,
      location: town,
      address: `${i/10}th Street, ${town}, Konaseema Region`,
      contact: `+91 ${9000000000 + i}`,
      imageUrl: `https://picsum.photos/seed/hosp${i}/800/600`
    });

    // Generate 1-2 doctors per hospital to reach ~200+ doctors
    const docCount = 1 + (i % 2);
    for (let j = 1; j <= docCount; j++) {
      const docId = `d${i}_${j}`;
      const specialty = specialties[(i + j) % specialties.length];
      doctors.push({
        id: docId,
        name: `Dr. ${['Arjun', 'Bhavana', 'Chaitanya', 'Deepak', 'Eswar', 'Falak', 'Gautam'][i % 7]} ${['Reddy', 'Rao', 'Krishna', 'Varma', 'Naidu'][j % 5]}`,
        specialty: specialty,
        hospitalId: `h${i}`,
        bio: `Specialist in ${specialty} with extensive experience serving the ${town} community.`,
        imageUrl: `https://picsum.photos/seed/doc${docId}/400/400`,
        availability: {
          'Monday': ['09:00 AM', '11:00 AM'],
          'Wednesday': ['01:00 PM', '03:00 PM'],
          'Friday': ['10:00 AM', '12:00 PM', '04:00 PM']
        },
        rating: 4.0 + (Math.random() * 1.0),
        reviewCount: 20 + Math.floor(Math.random() * 200)
      });
    }
  }
  return { hospitals, doctors };
};

const { hospitals: GENERATED_HOSPITALS, doctors: GENERATED_DOCTORS } = generateMockData();

const generatePatientCode = () => {
  return Math.floor(10000 + Math.random() * 90000).toString();
};

export default function App() {
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [hospitals, setHospitals] = useState<Hospital[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedHospital, setSelectedHospital] = useState<string | null>(null);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isBookingModalOpen, setIsBookingModalOpen] = useState(false);
  const [isHospitalsModalOpen, setIsHospitalsModalOpen] = useState(false);
  const [selectedDoctor, setSelectedDoctor] = useState<Doctor | null>(null);
  const [bookingStep, setBookingStep] = useState<'details' | 'payment' | 'success'>('details');
  const [loading, setLoading] = useState(true);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<{ date: string, time: string } | null>(null);

  // --- Auth & Profile ---
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      if (u) {
        const docRef = doc(db, 'users', u.uid);
        const docSnap = await getDoc(docRef);
        if (docSnap.exists()) {
          const data = docSnap.data() as UserProfile;
          if (!data.patientCode) {
            const code = generatePatientCode();
            await setDoc(docRef, { ...data, patientCode: code }, { merge: true });
            setProfile({ ...data, patientCode: code });
          } else {
            setProfile(data);
          }
        } else {
          try {
            const newProfile: UserProfile = {
              uid: u.uid,
              email: u.email || '',
              displayName: u.displayName || 'User',
              role: 'patient',
              patientCode: generatePatientCode()
            };
            await setDoc(docRef, newProfile);
            setProfile(newProfile);
          } catch (e) {
            console.error("Profile creation error", e);
          }
        }
      } else {
        setProfile(null);
      }
      setLoading(false);
    });
    return unsub;
  }, []);

  // --- Data Seeding & Fetching ---
  useEffect(() => {
    async function initData() {
      try {
        // Hospitals
        const hSnap = await getDocs(collection(db, 'hospitals'));
        if (hSnap.empty) {
          if (auth.currentUser) {
            // Seed only top 20 to avoid rate limits in one go, but store full list in state
            for (const h of GENERATED_HOSPITALS.slice(0, 20)) {
              await setDoc(doc(db, 'hospitals', h.id), h);
            }
          }
          setHospitals(GENERATED_HOSPITALS);
        } else {
          setHospitals(hSnap.docs.map(d => ({ id: d.id, ...d.data() } as Hospital)));
        }

        // Doctors
        const dSnap = await getDocs(collection(db, 'doctors'));
        if (dSnap.empty) {
          if (auth.currentUser) {
            for (const d of GENERATED_DOCTORS.slice(0, 50)) {
              await setDoc(doc(db, 'doctors', d.id), d);
            }
          }
          setDoctors(GENERATED_DOCTORS);
        } else {
          setDoctors(dSnap.docs.map(d => ({ id: d.id, ...d.data() } as Doctor)));
        }
      } catch (e) {
        console.error("Data fetch/seed error - UI using fallback data", e);
        setHospitals(GENERATED_HOSPITALS);
        setDoctors(GENERATED_DOCTORS);
      }
    }
    initData();
  }, [user]); // Re-run when user logs in to attempt seeding if empty

  // --- Real-time Appointments ---
  useEffect(() => {
    if (!user) {
      setAppointments([]);
      return;
    }
    const q = query(
      collection(db, 'appointments'), 
      where('patientId', '==', user.uid),
      orderBy('createdAt', 'desc')
    );
    const unsub = onSnapshot(q, (snap) => {
      setAppointments(snap.docs.map(d => ({ id: d.id, ...d.data() } as Appointment)));
    });
    return unsub;
  }, [user]);

  const handleLogin = async () => {
    setIsSigningIn(true);
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
    } catch (err) {
      console.error(err);
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleLogout = () => signOut(auth);

  const filteredDoctors = useMemo(() => doctors.filter(doc => 
    (doc.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    doc.specialty.toLowerCase().includes(searchQuery.toLowerCase())) &&
    (!selectedHospital || doc.hospitalId === selectedHospital)
  ), [doctors, searchQuery, selectedHospital]);

  const handleBookAppointment = (date: string, time: string) => {
    if (!user) {
      handleLogin();
      return;
    }
    setSelectedSlot({ date, time });
    setBookingStep('payment');
  };

  const confirmPayment = async () => {
    if (!user || !selectedDoctor || !selectedSlot) return;
    
    try {
      const newAppointment = {
        patientId: user.uid,
        doctorId: selectedDoctor.id,
        hospitalId: selectedDoctor.hospitalId,
        date: selectedSlot.date,
        time: selectedSlot.time,
        status: 'confirmed',
        createdAt: serverTimestamp()
      };
      
      await addDoc(collection(db, 'appointments'), newAppointment);
      setBookingStep('success');
      
      // Attempt real notification
      if (Notification.permission === 'granted') {
        new Notification("Booking Confirmed", {
          body: `Successfully booked with ${selectedDoctor.name} on ${selectedSlot.date} at ${selectedSlot.time}`,
          icon: '/favicon.ico'
        });
      }
    } catch (err) {
      const errorInfo = {
        error: err instanceof Error ? err.message : 'Unknown error',
        operationType: 'create',
        path: 'appointments',
        authInfo: {
          userId: user.uid,
          email: user.email || '',
          emailVerified: user.emailVerified,
          isAnonymous: user.isAnonymous,
          providerInfo: user.providerData.map(p => ({ 
            providerId: p.providerId, 
            displayName: p.displayName || '', 
            email: p.email || '' 
          }))
        }
      };
      console.error("Booking failed:", JSON.stringify(errorInfo, null, 2));
      alert("Booking failed. Please check your connection and try again.");
    }
  };

  const requestNotificationPermission = () => {
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }
  };

  if (loading) return (
    <div className="min-h-screen grid place-items-center bg-[#f8fafc]">
      <div className="text-center">
        <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
        <p className="text-gray-600 font-medium">Konaseema Medical Hub...</p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f8fbff] text-slate-900 font-sans selection:bg-blue-100 selection:text-blue-900">
      {/* Registration Open Banner */}
      {!user && (
        <div className="bg-blue-600 text-white py-2 px-6 text-center text-xs font-bold tracking-widest uppercase animate-pulse">
          ✨ Limited Time: Registration is currently OPEN for Konaseema region. Sign up today! ✨
        </div>
      )}
      
      {/* Navigation */}
      <nav className="sticky top-0 z-40 bg-white/80 backdrop-blur-md border-b border-slate-200 px-6 py-4">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="p-2 bg-blue-600 rounded-xl">
              <ShieldCheck className="w-6 h-6 text-white" />
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-800">
              Konaseema<span className="text-blue-600">Med</span>
            </h1>
          </div>

          <div className="hidden md:flex items-center gap-8 text-sm font-medium text-slate-600">
            <a href="#" className="hover:text-blue-600 transition-colors">Home</a>
            <a href="#hospitals" onClick={(e) => { e.preventDefault(); setIsHospitalsModalOpen(true); }} className="hover:text-blue-600 transition-colors">Hospitals List</a>
            <a href="#about" className="hover:text-blue-600 transition-colors">About Us</a>
            <a href="#help" onClick={(e) => { e.preventDefault(); setIsChatOpen(true); }} className="hover:text-blue-600 transition-colors">Help</a>
          </div>

          <div className="flex items-center gap-4">
            {user ? (
              <div className="flex items-center gap-3">
                <div className="text-right hidden sm:block">
                  <p className="text-xs font-semibold text-slate-900">{user.displayName}</p>
                  <p className="text-[10px] text-blue-600 font-bold">Patient Code: {profile?.patientCode || '-----'}</p>
                </div>
                <img src={user.photoURL || ''} alt="User" className="w-9 h-9 rounded-full ring-2 ring-blue-50 ring-offset-2" />
                <button onClick={handleLogout} className="p-2 text-slate-400 hover:text-red-500 transition-colors">
                  <LogOut className="w-5 h-5" />
                </button>
              </div>
            ) : (
              <button 
                onClick={handleLogin}
                disabled={isSigningIn}
                className="bg-blue-600 text-white px-5 py-2 rounded-full text-sm font-semibold hover:bg-blue-700 transition-all shadow-lg shadow-blue-200 disabled:opacity-50 flex items-center gap-2"
              >
                {isSigningIn ? (
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : null}
                {isSigningIn ? 'Signing In...' : 'Sign In'}
              </button>
            )}
          </div>
        </div>
      </nav>

      {/* Hero Search */}
      <header className="relative pt-16 pb-12 px-6 overflow-hidden">
        <div className="absolute inset-0 z-0 bg-[radial-gradient(circle_at_50%_-20%,rgba(59,130,246,0.1),transparent)]" />
        <div className="max-w-4xl mx-auto text-center relative z-10">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
          >
            <h2 className="text-4xl md:text-5xl font-extrabold text-slate-900 mb-4 tracking-tight">
              Quality Care, <span className="text-blue-600">Right Around the Corner</span>
            </h2>
            <p className="text-lg text-slate-500 mb-10 max-w-2xl mx-auto">
              Book OP appointments instantly at 200+ hospitals across Rayulapalem and Rajahmundry.
            </p>
          </motion.div>

          <div className="relative max-w-2xl mx-auto">
            <div className="absolute inset-y-0 left-5 flex items-center pointer-events-none">
              <Search className="w-5 h-5 text-slate-400" />
            </div>
            <input 
              type="text" 
              placeholder="Search by specialty, doctor, or health concern..."
              className="w-full pl-14 pr-32 py-5 bg-white border-none rounded-2xl shadow-2xl shadow-slate-200/50 focus:ring-2 focus:ring-blue-500 transition-all outline-none text-slate-800"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <button className="absolute right-3 top-2 bottom-2 bg-blue-600 text-white px-6 rounded-xl font-semibold hover:bg-blue-700 transition-colors">
              Find Care
            </button>
          </div>

          <div className="mt-8 flex flex-wrap justify-center gap-3">
            {['General Medicine', 'Cardiology', 'Pediatrics', 'Orthopedics', 'Dermatology'].map(tag => (
              <button 
                key={tag}
                onClick={() => setSearchQuery(tag)}
                className="px-4 py-1.5 bg-blue-50 text-blue-700 rounded-full text-xs font-semibold hover:bg-blue-100 transition-colors"
              >
                {tag}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main id="hospitals" className="max-w-7xl mx-auto px-6 pb-24 grid lg:grid-cols-12 gap-10">
        {/* Sidebar Filters */}
        <div className="lg:col-span-3 space-y-8">
          <div>
            <h3 className="text-xl font-bold text-slate-800 mb-4 flex items-center gap-2">
              <HospitalIcon className="w-5 h-5 text-blue-600" />
              Hospitals
            </h3>
            <div className="space-y-3 max-h-[500px] overflow-y-auto pr-2 scrollbar-thin">
              <button 
                onClick={() => setSelectedHospital(null)}
                className={cn(
                  "w-full text-left px-4 py-3 rounded-xl text-sm font-medium transition-all border sticky top-0 z-10",
                  !selectedHospital ? "bg-blue-600 text-white border-blue-600 shadow-lg shadow-blue-200" : "bg-white text-slate-600 border-slate-100 hover:border-blue-200"
                )}
              >
                All Facilities ({hospitals.length})
              </button>
              {hospitals.map(h => (
                <button 
                  key={h.id}
                  onClick={() => setSelectedHospital(h.id)}
                  className={cn(
                    "w-full text-left px-4 py-3 rounded-xl text-sm font-medium transition-all border",
                    selectedHospital === h.id ? "bg-blue-600 text-white border-blue-600 shadow-lg shadow-blue-200" : "bg-white text-slate-600 border-slate-100 hover:border-blue-200"
                  )}
                >
                  <p className="font-bold truncate">{h.name}</p>
                  <p className="text-[10px] opacity-80 mt-1 flex items-center gap-1">
                    <MapPin className="w-3 h-3" /> {h.location}
                  </p>
                </button>
              ))}
            </div>
          </div>

          {user && (
            <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-sm">
              <h3 className="font-bold text-slate-800 mb-4 flex items-center gap-2">
                <Calendar className="w-5 h-5 text-blue-600" />
                My Bookings
              </h3>
              <div className="space-y-4">
                {appointments.slice(0, 3).map(apt => (
                  <div key={apt.id} className="pb-4 border-b border-slate-50 last:border-0 last:pb-0">
                    <p className="text-sm font-bold text-slate-800">
                      {doctors.find(d => d.id === apt.doctorId)?.name}
                    </p>
                    <div className="flex items-center justify-between mt-2">
                      <span className="text-[10px] text-slate-500 font-medium">{apt.date} • {apt.time}</span>
                      <span className={cn(
                        "px-2 py-0.5 rounded text-[8px] font-bold uppercase tracking-wider",
                        apt.status === 'confirmed' ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"
                      )}>
                        {apt.status}
                      </span>
                    </div>
                  </div>
                ))}
                {appointments.length === 0 && (
                  <p className="text-xs text-slate-400 italic">No upcoming appointments.</p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Doctor Grid */}
        <div className="lg:col-span-9">
          <div className="flex items-center justify-between mb-8">
            <h3 className="text-2xl font-bold text-slate-800">
              {filteredDoctors.length} Specialists Available
            </h3>
          </div>

          <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-6">
            <AnimatePresence mode="popLayout">
              {filteredDoctors.map((doc) => (
                <motion.div
                  layout
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  key={doc.id}
                  className="group bg-white rounded-3xl border border-slate-200 overflow-hidden hover:border-blue-400 hover:shadow-2xl hover:shadow-blue-100 transition-all duration-300"
                >
                  <div className="relative h-48 overflow-hidden">
                    <img 
                      src={doc.imageUrl} 
                      alt={doc.name} 
                      className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-500" 
                      referrerPolicy="no-referrer"
                    />
                    <div className="absolute top-4 right-4 bg-white/90 backdrop-blur px-2 py-1 rounded-lg flex items-center gap-1 shadow-sm">
                      <Star className="w-3 h-3 text-amber-500 fill-amber-500" />
                      <span className="text-xs font-bold text-slate-800">{doc.rating}</span>
                    </div>
                  </div>
                  <div className="p-6">
                    <p className="text-blue-600 text-xs font-extrabold uppercase tracking-widest mb-1">{doc.specialty}</p>
                    <h4 className="text-xl font-bold text-slate-900 group-hover:text-blue-600 transition-colors mb-2">{doc.name}</h4>
                    <p className="text-slate-500 text-xs line-clamp-2 mb-4 leading-relaxed font-medium">
                      {doc.bio}
                    </p>
                    
                    <div className="flex items-center gap-3 mb-6 p-3 bg-slate-50 rounded-2xl">
                      <div className="p-2 bg-white rounded-xl shadow-sm">
                        <HospitalIcon className="w-4 h-4 text-slate-400" />
                      </div>
                      <div className="overflow-hidden">
                        <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Facility</p>
                        <p className="text-xs font-bold text-slate-700 truncate">
                          {hospitals.find(h => h.id === doc.hospitalId)?.name}
                        </p>
                      </div>
                    </div>

                    <button 
                      onClick={() => {
                        setSelectedDoctor(doc);
                        setIsBookingModalOpen(true);
                        setBookingStep('details');
                      }}
                      className="w-full bg-slate-900 text-white py-4 rounded-2xl font-bold flex items-center justify-center gap-2 group-hover:bg-blue-600 transition-colors"
                    >
                      Book Appointment
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </div>
      </main>

      {/* AI Help Bot Toggle */}
      <button 
        onClick={() => setIsChatOpen(!isChatOpen)}
        className="fixed bottom-8 right-8 z-50 p-5 bg-blue-600 text-white rounded-3xl shadow-2xl shadow-blue-300 hover:scale-110 active:scale-95 transition-all group"
      >
        <MessageSquare className={cn("w-7 h-7 transition-transform", isChatOpen && "rotate-90")} />
        <span className="absolute right-full mr-4 bg-slate-900 text-white text-xs py-2 px-4 rounded-xl whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
          Medical AI Assistant
        </span>
      </button>

      {/* Modals & Overlays */}
      <AnimatePresence>
        {isChatOpen && (
          <AIChatBot onClose={() => setIsChatOpen(false)} />
        )}

        {isHospitalsModalOpen && (
          <div className="fixed inset-0 z-[70] grid place-items-center p-6">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsHospitalsModalOpen(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-md" 
            />
            <motion.div 
              initial={{ opacity: 0, y: 50 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 50 }}
              className="relative w-full max-w-6xl h-[85vh] bg-white rounded-[3rem] shadow-2xl overflow-hidden flex flex-col"
            >
              <div className="p-8 border-b border-slate-100 flex items-center justify-between bg-white sticky top-0 z-10">
                <div>
                  <h2 className="text-3xl font-black text-slate-900">Hospital Network</h2>
                  <p className="text-slate-500 font-medium">Browsing 200+ partner facilities in the Konaseema region</p>
                </div>
                <button 
                  onClick={() => setIsHospitalsModalOpen(false)}
                  className="p-3 bg-slate-100 rounded-2xl hover:bg-slate-200 transition-colors"
                >
                  <X className="w-6 h-6" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-8 scrollbar-thin">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                  {hospitals.map(h => (
                    <motion.div 
                      key={h.id}
                      whileHover={{ scale: 1.02 }}
                      className="group cursor-pointer bg-slate-50 rounded-3xl overflow-hidden border border-slate-100 hover:border-blue-400 hover:bg-white transition-all shadow-sm hover:shadow-xl"
                      onClick={() => {
                        setSelectedHospital(h.id);
                        setIsHospitalsModalOpen(false);
                        const element = document.getElementById('hospitals');
                        element?.scrollIntoView({ behavior: 'smooth' });
                      }}
                    >
                      <div className="h-40 overflow-hidden relative">
                        <img src={h.imageUrl} alt={h.name} className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-500" referrerPolicy="no-referrer" />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent flex items-end p-4 opacity-0 group-hover:opacity-100 transition-opacity">
                          <p className="text-white text-[10px] font-bold uppercase tracking-widest">Select Facility</p>
                        </div>
                      </div>
                      <div className="p-5">
                        <h4 className="font-bold text-slate-900 text-sm mb-1 group-hover:text-blue-600 transition-colors">{h.name}</h4>
                        <p className="text-xs text-slate-500 flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-blue-500" /> {h.location}
                        </p>
                        <p className="text-[10px] text-slate-400 mt-2 font-medium truncate">{h.address}</p>
                      </div>
                    </motion.div>
                  ))}
                </div>
              </div>
            </motion.div>
          </div>
        )}

        {isBookingModalOpen && selectedDoctor && (
          <div className="fixed inset-0 z-[60] grid place-items-center p-6">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsBookingModalOpen(false)}
              className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm" 
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="relative w-full max-w-xl bg-white rounded-[2.5rem] shadow-2xl overflow-hidden"
            >
              <div className="absolute top-6 right-6 z-10">
                <button onClick={() => setIsBookingModalOpen(false)} className="p-2 bg-slate-100 rounded-full hover:bg-slate-200 transition-colors">
                  <X className="w-5 h-5" />
                </button>
              </div>

              {bookingStep === 'details' && (
                <div className="p-8">
                  <div className="flex items-center gap-4 mb-8">
                    <img src={selectedDoctor.imageUrl} alt={selectedDoctor.name} className="w-16 h-16 rounded-2xl object-cover ring-4 ring-blue-50" />
                    <div>
                      <h3 className="text-2xl font-bold text-slate-900">{selectedDoctor.name}</h3>
                      <p className="text-blue-600 font-bold text-sm tracking-wide">{selectedDoctor.specialty}</p>
                    </div>
                  </div>

                  <div className="space-y-6">
                    <div>
                      <h4 className="text-xs font-extrabold uppercase tracking-widest text-slate-400 mb-3">Availability Calendar</h4>
                      <div className="grid grid-cols-2 gap-3">
                        {Object.entries(selectedDoctor.availability).map(([day, slots]) => (
                          <div key={day} className="p-4 bg-slate-50 rounded-2xl border border-slate-100">
                            <p className="text-xs font-bold text-slate-900 mb-2">{day}</p>
                            <div className="flex flex-wrap gap-2">
                              {slots.map(slot => (
                                <button
                                  key={slot}
                                  onClick={() => setSelectedSlot({ date: day, time: slot })}
                                  className={cn(
                                    "px-2 py-1 text-[10px] font-bold rounded-lg shadow-sm border transition-all",
                                    selectedSlot?.date === day && selectedSlot?.time === slot
                                      ? "bg-blue-600 text-white border-blue-600 scale-105"
                                      : "bg-white text-blue-600 border-blue-50 hover:border-blue-200"
                                  )}
                                >
                                  {slot}
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="p-4 bg-blue-50 rounded-2xl flex items-start gap-4">
                      <div className="p-2 bg-white rounded-xl text-blue-600 shadow-sm">
                        <Clock className="w-5 h-5" />
                      </div>
                      <div>
                        <p className="text-sm font-bold text-blue-900">Standard OP Slot: 15 Mins</p>
                        <p className="text-xs text-blue-700/70 font-medium">Please arrive 10 minutes before your scheduled time.</p>
                      </div>
                    </div>

                    <button 
                      onClick={() => {
                        if (selectedSlot) setBookingStep('payment');
                        else alert("Please select a time slot first.");
                      }}
                      className="w-full bg-blue-600 text-white py-5 rounded-3xl font-bold text-lg hover:bg-blue-700 transition-all shadow-xl shadow-blue-200 disabled:opacity-50"
                    >
                      Continue to Payment
                    </button>
                  </div>
                </div>
              )}

              {bookingStep === 'payment' && (
                <div className="p-10 text-center">
                  <div className="w-20 h-20 bg-blue-50 rounded-[2rem] grid place-items-center mx-auto mb-6">
                    <CreditCard className="w-10 h-10 text-blue-600" />
                  </div>
                  <h3 className="text-3xl font-black text-slate-900 mb-2">Secure Payment</h3>
                  <p className="text-slate-500 mb-8 font-medium">Complete payment to finalize your booking.</p>
                  
                  <div className="bg-slate-50 rounded-3xl p-6 mb-8 text-left space-y-4">
                    <div className="flex justify-between items-center pb-4 border-b border-slate-200">
                      <span className="text-slate-500 font-medium">Consultation Fee</span>
                      <span className="font-bold text-slate-900">₹500.00</span>
                    </div>
                    <div className="flex justify-between items-center pt-2">
                      <span className="text-slate-900 font-bold">Total Payable</span>
                      <span className="text-xl font-black text-blue-600">₹500.00</span>
                    </div>
                  </div>

                  <button 
                    onClick={confirmPayment}
                    className="w-full bg-slate-900 text-white py-5 rounded-3xl font-bold text-lg hover:scale-[1.02] transition-transform flex items-center justify-center gap-3"
                  >
                    Pay ₹500 Now
                    <ChevronRight className="w-5 h-5" />
                  </button>
                  <p className="mt-4 text-[10px] text-slate-400 font-bold uppercase tracking-widest flex items-center justify-center gap-2">
                    <ShieldCheck className="w-3 h-3 text-green-500" />
                    256-bit encrypted secure transaction
                  </p>
                </div>
              )}

              {bookingStep === 'success' && (
                <div className="p-12 text-center">
                  <motion.div 
                    initial={{ scale: 0.5, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    className="w-24 h-24 bg-green-100 rounded-full grid place-items-center mx-auto mb-8"
                  >
                    <CheckCircle2 className="w-12 h-12 text-green-600" />
                  </motion.div>
                  <h3 className="text-3xl font-black text-slate-900 mb-3">Booking Confirmed!</h3>
                  <p className="text-slate-500 mb-10 max-w-sm mx-auto font-medium">
                    Your appointment with {selectedDoctor.name} has been successfully scheduled.
                  </p>
                  
                  <div className="flex gap-4">
                    <button 
                      onClick={() => setIsBookingModalOpen(false)}
                      className="flex-1 border-2 border-slate-100 text-slate-600 py-4 rounded-2xl font-bold hover:bg-slate-50 transition-colors"
                    >
                      Close
                    </button>
                    <button 
                      className="flex-1 bg-blue-600 text-white py-4 rounded-2xl font-bold shadow-lg shadow-blue-100"
                    >
                      View Ticket
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <footer id="about" className="bg-white border-t border-slate-100 py-16 px-6">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row justify-between gap-12">
          <div className="max-w-xs">
            <div className="flex items-center gap-2 mb-6" id="about">
              <ShieldCheck className="w-8 h-8 text-blue-600" />
              <h1 className="text-2xl font-black tracking-tighter text-slate-900">Konaseema Medical Hub</h1>
            </div>
            <p className="text-slate-500 text-sm leading-relaxed mb-6">
              Konaseema Medical Hub is the region's leading digital health connector. We bridge the gap between patients and 200+ hospitals across Rayulapalem and Rajahmundry, ensuring quality care is just a click away.
            </p>
            <div className="flex gap-4">
              <div 
                onClick={requestNotificationPermission}
                className="w-10 h-10 bg-slate-50 rounded-xl grid place-items-center hover:bg-blue-50 transition-colors cursor-pointer ring-1 ring-slate-100 group"
              >
                <Bell className="w-5 h-5 text-slate-400 group-hover:text-blue-600" />
              </div>
              <div className="w-10 h-10 bg-slate-50 rounded-xl grid place-items-center hover:bg-blue-50 transition-colors cursor-pointer ring-1 ring-slate-100 group">
                <Plus className="w-5 h-5 text-slate-400 group-hover:text-blue-600" />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-12">
            <div>
              <h4 className="text-xs font-black uppercase tracking-widest text-slate-400 mb-6">Regions</h4>
              <ul className="space-y-4 text-sm font-semibold text-slate-600">
                <li className="hover:text-blue-600 cursor-pointer">Rayulapalem</li>
                <li className="hover:text-blue-600 cursor-pointer">Rajahmundry</li>
                <li className="hover:text-blue-600 cursor-pointer">Kakinada</li>
                <li className="hover:text-blue-600 cursor-pointer">Amalapuram</li>
              </ul>
            </div>
            <div id="help">
              <h4 className="text-xs font-black uppercase tracking-widest text-slate-400 mb-6">Help & Support</h4>
              <ul className="space-y-4 text-sm font-semibold text-slate-600">
                <li onClick={() => setIsChatOpen(true)} className="hover:text-blue-600 cursor-pointer">AI Health Chat</li>
                <li className="hover:text-blue-600 cursor-pointer">Booking Support</li>
                <li className="hover:text-blue-600 cursor-pointer">Help Center</li>
                <li className="hover:text-blue-600 cursor-pointer">Contact Us</li>
              </ul>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}

function AIChatBot({ onClose }: { onClose: () => void }) {
  const [messages, setMessages] = useState<{ role: 'user' | 'bot'; text: string }[]>([
    { role: 'bot', text: "Hello! I'm your Medical Hub Assistant. I can help you find specialists, check OP timings, or understand your symptoms. How can I help you today?" }
  ]);
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);

  const handleSend = async () => {
    if (!input.trim() || isTyping) return;
    const userMsg = input.trim();
    setMessages(prev => [...prev, { role: 'user', text: userMsg }]);
    setInput('');
    setIsTyping(true);

    try {
      const model = ai.models.generateContent({
        model: MODELS.flash,
        config: {
          systemInstruction: `You are a helpful healthcare assistant for Konaseema Medical Hub, a hospital booking platform serving Rayulapalem and Rajahmundry. 
          You help users find doctors, understand appointment timings, and give general health advice. 
          Refer users to specific doctors (Ramesh Kumar - Cardiology, Sitalakshmi - Pediatrics, Murali Krishna - Ortho) when relevant.
          Always advise users to seek professional help for emergencies. Keep responses concise and friendly.`
        },
        contents: userMsg
      });

      const response = await model;
      setMessages(prev => [...prev, { role: 'bot', text: response.text || "I'm sorry, I couldn't process that. Please try again." }]);
    } catch (err) {
      console.error(err);
      setMessages(prev => [...prev, { role: 'bot', text: "Service temporarily unavailable. Please try again later." }]);
    } finally {
      setIsTyping(false);
    }
  };

  return (
    <motion.div 
      initial={{ opacity: 0, y: 100, scale: 0.8 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 100, scale: 0.8 }}
      className="fixed bottom-32 right-8 z-[70] w-full max-w-[400px] h-[550px] bg-white rounded-[2.5rem] shadow-2xl border border-slate-200 overflow-hidden flex flex-col"
    >
      <div className="bg-slate-900 p-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-blue-600 rounded-2xl grid place-items-center">
            <Stethoscope className="w-6 h-6 text-white" />
          </div>
          <div>
            <h3 className="text-white font-bold tracking-tight">AI Health Assistant</h3>
            <div className="flex items-center gap-2">
              <div className="w-1.5 h-1.5 bg-green-500 rounded-full animate-pulse" />
              <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Active & Ready</p>
            </div>
          </div>
        </div>
        <button onClick={onClose} className="text-slate-400 hover:text-white transition-colors">
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-6 space-y-6 scrollbar-thin scrollbar-thumb-slate-200">
        {messages.map((m, i) => (
          <div key={i} className={cn("flex flex-col", m.role === 'user' ? "items-end" : "items-start")}>
            <div className={cn(
              "max-w-[85%] p-4 rounded-3xl text-sm leading-relaxed",
              m.role === 'user' 
                ? "bg-blue-600 text-white rounded-tr-none shadow-lg shadow-blue-100" 
                : "bg-slate-50 text-slate-800 rounded-tl-none border border-slate-100"
            )}>
              <Markdown>{m.text}</Markdown>
            </div>
          </div>
        ))}
        {isTyping && (
          <div className="flex items-center gap-2 p-4 bg-slate-50 w-20 rounded-2xl animate-pulse">
            <span className="text-slate-400 text-xs font-black">...</span>
          </div>
        )}
      </div>

      <div className="p-6 bg-white border-t border-slate-100">
        <div className="relative group">
          <input 
            type="text" 
            placeholder="Ask anything..."
            className="w-full pl-6 pr-14 py-4 bg-slate-50 rounded-2xl border-none focus:ring-2 focus:ring-blue-500 transition-all outline-none text-slate-800"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSend()}
          />
          <button 
            onClick={handleSend}
            disabled={isTyping}
            className="absolute right-2 top-2 bottom-2 bg-slate-900 text-white px-4 rounded-xl hover:bg-blue-600 transition-colors disabled:opacity-50"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>
        <p className="mt-3 text-[10px] text-center text-slate-400 font-medium">
          Always consult a doctor for serious medical conditions.
        </p>
      </div>
    </motion.div>
  );
}
