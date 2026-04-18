import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import TutorSidebar from '../components/TutorSidebar';
import { Bell, CheckCircle, XCircle, Info } from 'lucide-react';
import { db } from '../firebaseConfig';
import {
    collection, query, where, onSnapshot,
    writeBatch, getDocs, doc
} from 'firebase/firestore';

const TutorNotifications = () => {
    const [notifications, setNotifications] = useState([]);
    const [loading, setLoading] = useState(true);
    const navigate = useNavigate();

    // ── Real-time listener for tutor notifications ──
    useEffect(() => {
        const userStr = localStorage.getItem('tutor_currentUser');
        if (!userStr) {
            navigate('/tutor-login');
            return;
        }
        
        const user = JSON.parse(userStr);
        if (!user || !user.uid) return;

        const q = query(
            collection(db, 'tutorNotifications'),
            where('tutorId', '==', user.uid)
        );

        const unsub = onSnapshot(q, (snapshot) => {
            const data = snapshot.docs.map(d => {
                const notif = { id: d.id, ...d.data() };
                if (notif.read === false) {
                    import('firebase/firestore').then(({ updateDoc, doc }) => {
                        updateDoc(doc(db, 'tutorNotifications', notif.id), { read: true }).catch(() => {});
                    });
                }
                return notif;
            });
            // Sort locally to prevent requiring a composite index in Firestore
            data.sort((a, b) => {
                const timeA = a.createdAt?.toMillis ? a.createdAt.toMillis() : Date.now();
                const timeB = b.createdAt?.toMillis ? b.createdAt.toMillis() : Date.now();
                return timeB - timeA;
            });
            setNotifications(data);
            setLoading(false);
        });

        return () => unsub();
    }, [navigate]);

    // ── Clear all notifications ──
    const clearNotifications = async () => {
        const userStr = localStorage.getItem('tutor_currentUser');
        if (!userStr) return;
        const user = JSON.parse(userStr);

        const q = query(
            collection(db, 'tutorNotifications'),
            where('tutorId', '==', user.uid)
        );
        const snapshot = await getDocs(q);
        const batch = writeBatch(db);
        snapshot.docs.forEach(d => batch.delete(doc(db, 'tutorNotifications', d.id)));
        await batch.commit();
    };

    const getIcon = (type) => {
        switch (type) {
            case 'request_approved': return <CheckCircle size={20} className="text-green-500" />;
            case 'request_rejected': return <XCircle size={20} className="text-red-500" />;
            case 'info': return <Info size={20} className="text-blue-500" />;
            default: return <Bell size={20} className="text-primary" />;
        }
    };

    const formatTime = (timestamp) => {
        if (!timestamp) return '';
        const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
        return date.toLocaleString();
    };

    return (
        <div className="flex min-h-screen bg-background">
            <TutorSidebar />
            <main className="flex-1 ml-64 p-8 max-w-5xl">
                <div className="flex justify-between items-center mb-6">
                    <div>
                        <h1 className="text-3xl font-bold text-gray-800">Notifications</h1>
                        <p className="text-gray-500 mt-2">Stay updated on the status of your student access requests.</p>
                    </div>
                    {notifications.length > 0 && (
                        <button
                            onClick={clearNotifications}
                            className="bg-card hover:bg-white text-gray-600 px-4 py-2 border border-gray-200 rounded-lg shadow-sm transition-colors text-sm font-medium"
                        >
                            Clear All
                        </button>
                    )}
                </div>

                {loading ? (
                    <div className="text-center p-8 text-gray-400">Loading notifications...</div>
                ) : (
                    <div className="space-y-4">
                        {notifications.length === 0 ? (
                            <div className="bg-card rounded-2xl p-8 border border-gray-100 flex flex-col items-center justify-center text-center shadow-sm">
                                <div className="bg-primary/5 p-4 rounded-full mb-4">
                                    <Bell size={32} className="text-gray-400" />
                                </div>
                                <h3 className="font-bold text-gray-800 text-lg mb-1">All caught up!</h3>
                                <p className="text-gray-500">You don't have any new notifications.</p>
                            </div>
                        ) : (
                            notifications.map((notif) => {
                                const isApproved = notif.type === 'request_approved';
                                return (
                                    <div
                                        key={notif.id}
                                        onClick={() => isApproved ? navigate('/tutor-dashboard') : null}
                                        className={`bg-card rounded-2xl p-5 border shadow-sm flex items-start space-x-4 transition-all ${isApproved ? 'cursor-pointer hover:border-green-400 hover:shadow-md border-green-100' : 'border-gray-100 hover:border-secondary'}`}
                                    >
                                        <div className="bg-white p-3 rounded-full shadow-sm">
                                            {getIcon(notif.type)}
                                        </div>
                                        <div className="flex-1">
                                            <p className="font-medium text-gray-800 text-lg">{notif.text}</p>
                                            <p className="text-sm text-gray-400 mt-1">{formatTime(notif.createdAt)}</p>
                                        </div>
                                        {isApproved && (
                                            <div className="text-green-600 font-bold text-sm bg-green-50 px-3 py-1 rounded-lg self-center border border-green-200">
                                                Go to Dashboard →
                                            </div>
                                        )}
                                    </div>
                                );
                            })
                        )}
                    </div>
                )}
            </main>
        </div>
    );
};

export default TutorNotifications;
