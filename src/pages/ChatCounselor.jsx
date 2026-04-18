import React, { useState, useRef, useEffect } from 'react';
import { Send, UserRound, ArrowLeft, Calendar, X, CheckCheck, Clock } from 'lucide-react';
import { Link } from 'react-router-dom';
import { db, auth } from '../firebaseConfig';
import {
    collection, addDoc, query, orderBy, updateDoc,
    onSnapshot, serverTimestamp, doc, setDoc, getDoc
} from 'firebase/firestore';
import { analyzeMood } from '../utils/moodAnalyzer';

const formatTimestamp = (ts) => {
    if (!ts) return new Date().toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    if (ts.toDate) return ts.toDate().toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    if (typeof ts === 'string' || typeof ts === 'number') return new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    return new Date().toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const parseSlotToMillis = (dateStr, timeStr) => {
    if (!dateStr || !timeStr) return NaN;
    try {
        let tStr = timeStr.trim();
        let hours = 0, mins = 0;
        let modifier = tStr.match(/[a-zA-Z]+/)?.[0]?.toLowerCase();
        let timePart = tStr.replace(/[a-zA-Z]+/, '').trim();
        let [h, m] = timePart.split(':');
        hours = parseInt(h || '0', 10);
        mins = parseInt(m || '0', 10);
        if (modifier === 'pm' && hours < 12) hours += 12;
        if (modifier === 'am' && hours === 12) hours = 0;

        if (dateStr.includes('/')) {
            const parsed = new Date(`${dateStr} ${timeStr}`).getTime();
            if (!isNaN(parsed)) return parsed;
        }
        
        let dParts = dateStr.split('-');
        if (dParts.length === 3) {
             return new Date(parseInt(dParts[0], 10), parseInt(dParts[1], 10) - 1, parseInt(dParts[2], 10), hours, mins, 0).getTime();
        }
        return new Date(`${dateStr}T${hours.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:00`).getTime();
    } catch (e) {
        return NaN;
    }
};

const initializingChats = new Set();

const ChatCounselor = () => {
    const [messages, setMessages] = useState([]);
    const [input, setInput] = useState('');
    const [loading, setLoading] = useState(true);
    const [chatMetadata, setChatMetadata] = useState(null);
    const [slots, setSlots] = useState([]);
    const [showSlotsModal, setShowSlotsModal] = useState(false);
    const [slotTimeStatus, setSlotTimeStatus] = useState('none');
    const messagesEndRef = useRef(null);

    const userStr = localStorage.getItem('counseling_currentUser');
    const user = userStr ? JSON.parse(userStr) : null;
    const chatId = user?.uid || 'unknown';

    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages]);

    useEffect(() => {
        if (!user) return;

        const ensureChatRoom = async () => {
            if (initializingChats.has(chatId)) return;
            initializingChats.add(chatId);

            const chatRef = doc(db, 'counselorChats', chatId);
            const snap = await getDoc(chatRef);
            if (!snap.exists()) {
                await setDoc(chatRef, {
                    studentId: user.uid,
                    studentEmail: user.email,
                    createdAt: serverTimestamp()
                });
                await addDoc(collection(db, 'counselorChats', chatId, 'messages'), {
                    text: "Hello! I'm your assigned counselor. How can I support you today?",
                    sender: 'counselor',
                    createdAt: serverTimestamp()
                });
            }
        };

        ensureChatRoom();

        const q = query(
            collection(db, 'counselorChats', chatId, 'messages'),
            orderBy('createdAt', 'asc')
        );
        const unsub = onSnapshot(q, (snapshot) => {
            const msgs = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));

            msgs.forEach(msg => {
                if ((msg.sender === 'counselor' || msg.sender === 'system') && !msg.read) {
                    updateDoc(doc(db, 'counselorChats', chatId, 'messages', msg.id), { read: true }).catch(() => {});
                }
            });

            msgs.sort((a, b) => {
                const tA = a.createdAt?.toMillis ? a.createdAt.toMillis() : Date.now() + 100000;
                const tB = b.createdAt?.toMillis ? b.createdAt.toMillis() : Date.now() + 100000;
                return tA - tB;
            });
            setMessages(msgs);
            setLoading(false);
        });

        const chatUnsub = onSnapshot(doc(db, 'counselorChats', chatId), (docSnap) => {
            if (docSnap.exists()) {
                const data = docSnap.data();
                console.log("chatMetadata updated:", data);
                setChatMetadata(data);
            }
        });

        const slotsUnsub = onSnapshot(collection(db, 'counselorSlots'), (snapshot) => {
            setSlots(snapshot.docs.map(d => ({ id: d.id, ...d.data() })));
        });

        return () => { unsub(); chatUnsub(); slotsUnsub(); };
    }, [chatId]);

    const slotStatus = chatMetadata?.slotStatus;

    let isSlotApproved = false;
    let approvedSlotDetails = null;

    // Better Logic: Find all confirmed slots and pick the most relevant one (Active > Upcoming (soonest) > Expired (most recent))
    const userConfirmedSlots = slots
        .filter(s => s.bookedByUid === chatId && s.status === 'confirmed')
        .map(s => {
            try {
                const start = parseSlotToMillis(s.date, s.startTime || s.time);
                let end;
                if (s.endTime) {
                    end = parseSlotToMillis(s.date, s.endTime);
                } else {
                    end = start + 60 * 60 * 1000; // Default 1 hour
                }
                return { ...s, startMillis: start, endMillis: end };
            } catch (e) {
                return null;
            }
        })
        .filter(s => s && !isNaN(s.startMillis))
        .sort((a, b) => {
            const now = Date.now();
            const isActiveA = now >= a.startMillis && now <= a.endMillis;
            const isActiveB = now >= b.startMillis && now <= b.endMillis;

            // 1. If one is active and other isn't, active wins
            if (isActiveA && !isActiveB) return -1;
            if (isActiveB && !isActiveA) return 1;

            // 2. If both are active, the one ending later wins
            if (isActiveA && isActiveB) return b.endMillis - a.endMillis;

            // 3. If neither is active, handle upcoming vs expired
            const isUpcomingA = now < a.startMillis;
            const isUpcomingB = now < b.startMillis;

            if (isUpcomingA && !isUpcomingB) return -1;
            if (isUpcomingB && !isUpcomingA) return 1;

            // 4. If both are upcoming, soonest wins
            if (isUpcomingA && isUpcomingB) return a.startMillis - b.startMillis;

            // 5. If both are expired, most recent wins
            return b.startMillis - a.startMillis;
        });

    if (userConfirmedSlots.length > 0) {
        isSlotApproved = true;
        approvedSlotDetails = {
            date: userConfirmedSlots[0].date,
            time: userConfirmedSlots[0].startTime || userConfirmedSlots[0].time,
            endTime: userConfirmedSlots[0].endTime,
            slotId: userConfirmedSlots[0].id
        };
    } else if (slotStatus === 'approved' && chatMetadata?.approvedSlot) {
        // Fallback to chat metadata only if no confirmed slots found in the slots collection
        isSlotApproved = true;
        approvedSlotDetails = chatMetadata.approvedSlot;
    }

    const endSlotDateMillis = React.useMemo(() => {
        if (!approvedSlotDetails) return null;
        try {
            const start = parseSlotToMillis(approvedSlotDetails.date, approvedSlotDetails.time);
            if (isNaN(start)) return null;
            let endSlotDate = start + 60 * 60 * 1000;
            
            if (approvedSlotDetails.endTime) {
                const parsedEnd = parseSlotToMillis(approvedSlotDetails.date, approvedSlotDetails.endTime);
                if (!isNaN(parsedEnd)) endSlotDate = parsedEnd;
            } else if (approvedSlotDetails.slotId) {
                const matchedSlot = slots.find(s => s.id === approvedSlotDetails.slotId);
                if (matchedSlot && matchedSlot.endTime) {
                    const parsedEnd = parseSlotToMillis(approvedSlotDetails.date, matchedSlot.endTime);
                    if (!isNaN(parsedEnd)) endSlotDate = parsedEnd;
                }
            }
            return endSlotDate;
        } catch (e) {
            return null;
        }
    }, [approvedSlotDetails, slots]);

    // FIX: Real-time update
    useEffect(() => {
        const checkStatus = () => {
            if (!approvedSlotDetails) return 'none';
            const slot = approvedSlotDetails;

            try {
                const currentTime = new Date().getTime();
                
                // Convert correctly using the expected structure
                const start = parseSlotToMillis(slot.date, slot.time || slot.startTime);
                if (isNaN(start)) return 'none';
                
                let end;
                if (slot.endTime) {
                    end = parseSlotToMillis(slot.date, slot.endTime);
                } else if (endSlotDateMillis) {
                    end = endSlotDateMillis;
                } else {
                    end = start + 60 * 60 * 1000;
                }

                if (isNaN(end)) end = start + 60 * 60 * 1000;

                // FIX: Time comparison
                const isWithinSlot = currentTime >= start && currentTime <= end;

                // FIX: temporary debug logs
                console.log("Current:", currentTime);
                console.log("Start:", start);
                console.log("End:", end);
                console.log("Within Slot:", isWithinSlot);

                if (currentTime < start) return 'upcoming';
                if (currentTime > end) return 'expired';
                if (isWithinSlot) return 'active';
                return 'none';
            } catch (e) {
                return 'none';
            }
        };

        const interval = setInterval(() => {
            setSlotTimeStatus(checkStatus());
        }, 10000);
        setSlotTimeStatus(checkStatus());
        return () => clearInterval(interval);
    }, [approvedSlotDetails, endSlotDateMillis]);

    // NEW: Timer logic
    const [remainingTime, setRemainingTime] = useState(0);

    useEffect(() => {
        if (!endSlotDateMillis || slotTimeStatus !== 'active') {
            setRemainingTime(0);
            return;
        }
        const updateTimer = () => {
            const currentTime = new Date().getTime();
            const diff = endSlotDateMillis - currentTime;
            setRemainingTime(diff > 0 ? diff : 0);
        };
        const interval = setInterval(updateTimer, 1000);
        updateTimer();
        return () => clearInterval(interval);
    }, [endSlotDateMillis, slotTimeStatus]);

    const formatTimer = (ms) => {
        if (ms <= 0) return "00:00";
        const totalSeconds = Math.floor(ms / 1000);
        const minutes = Math.floor(totalSeconds / 60);
        const seconds = totalSeconds % 60;
        return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
    };

    const isWithinSlot = isSlotApproved && slotTimeStatus === 'active';
    const canChat = isWithinSlot; // Alias to prevent breaking existing dependencies
    
    // NEW: Chat control update
    const lastMessage = messages.length > 0 ? messages[messages.length - 1] : null;

    // NEW: Counselor exit restriction
    const counselorActive = lastMessage?.sender === "counselor";
    
    // FIX: Chat enable condition
    // Simply keep it OPEN always, UNLESS a slot specifically expired.
    const isChatEnabled = slotTimeStatus !== 'expired' || counselorActive;
    
    const hasSentFreeMessage = messages.some(m => m.sender === 'student');
    const isInputEnabled = isChatEnabled;

    const handleSelectSlot = async (slot) => {
        const timeToUse = slot.startTime || slot.time;
        
        await updateDoc(doc(db, 'counselorSlots', slot.id), {
            isBooked: true,
            status: 'booked',
            bookedBy: user.email,
            bookedByEmail: user.email,
            bookedByUid: user.uid || chatId
        }).catch(() => {});

        await updateDoc(doc(db, 'counselorChats', chatId), {
            requestedSlot: { date: slot.date, time: timeToUse, endTime: slot.endTime || null, slotId: slot.id },
            slotStatus: 'requested'
        });
        
        await addDoc(collection(db, 'counselorNotifications'), {
            text: `Student (${user.email}) requested a slot on ${slot.date} (${timeToUse}${slot.endTime ? ` - ${slot.endTime}` : ''})`,
            type: 'slot_request',
            chatId,
            studentEmail: user.email,
            isSeen: false, // NEW: Notification red dot logic
            read: false,
            createdAt: serverTimestamp()
        });
        setShowSlotsModal(false);

        await addDoc(collection(db, 'counselorChats', chatId, 'messages'), {
            text: `You requested a slot on ${slot.date} (${timeToUse}${slot.endTime ? ` - ${slot.endTime}` : ''}). Please wait for counselor approval.`,
            sender: 'system',
            createdAt: serverTimestamp()
        });
    };

    const handleSend = async (e) => {
        e.preventDefault();
        if (!input.trim() || !user) return;

        const text = input.trim();
        setInput('');

        if (!isInputEnabled) {
            return;
        }

        await addDoc(collection(db, 'counselorChats', chatId, 'messages'), {
            text,
            sender: 'student',
            senderEmail: user.email,
            isSeen: false, // NEW: Notification red dot logic
            createdAt: serverTimestamp()
        });

        const mood = analyzeMood(text);
        await addDoc(collection(db, 'studentMoodLogs'), {
            studentId: user.uid,
            source: 'counselor_chat',
            text: text.length > 50 ? text.substring(0, 50) + '...' : text,
            score: mood.score,
            emotion: mood.emotion,
            dateStr: new Date().toLocaleDateString('en-US'),
            timestamp: serverTimestamp()
        });

        if (!canChat && !hasSentFreeMessage) {
            await addDoc(collection(db, 'counselorChats', chatId, 'messages'), {
                text: "Please check Slot Management for any available slots, or wait for the counselor to add one. Come back after booking a slot!",
                sender: 'system',
                createdAt: serverTimestamp()
            });
        }

        await updateDoc(doc(db, 'counselorChats', chatId), {
            lastSenderRole: 'student',
            lastMessage: text,
            lastMessageAt: serverTimestamp(),
            hasUnreadMessagesFromStudent: true
        }).catch(() => { });

        await addDoc(collection(db, 'counselorNotifications'), {
            text: `New message from student (${user.email})`,
            type: 'message',
            chatId,
            studentEmail: user.email,
            isSeen: false, // NEW: Notification red dot logic
            read: false,
            createdAt: serverTimestamp()
        });
    };

    return (
        <div className="min-h-screen bg-background flex flex-col">
            <header className="bg-card border-b border-gray-100 p-4 sticky top-0 z-10 flex items-center justify-between shadow-sm">
                <div className="flex items-center space-x-4">
                    <Link to="/dashboard" className="p-2 hover:bg-gray-100 rounded-full transition-colors">
                        <ArrowLeft size={20} className="text-gray-600" />
                    </Link>
                    <div className="flex items-center space-x-3">
                        <div className="bg-primary/20 text-primary p-2 rounded-full">
                            <UserRound size={24} />
                        </div>
                        <div>
                            <h1 className="font-bold text-gray-800">College Counselor</h1>
                            {isSlotApproved && approvedSlotDetails && (
                                <p className="text-xs text-green-500">
                                    Slot approved: {approvedSlotDetails.date} at {approvedSlotDetails.time}
                                </p>
                            )}
                        </div>
                    </div>
                </div>
                <button
                    onClick={() => setShowSlotsModal(true)}
                    className="flex items-center space-x-2 bg-primary/10 text-primary px-4 py-2 rounded-full hover:bg-primary/20 transition-colors"
                >
                    <Calendar size={18} />
                    <span className="font-medium text-sm">Select Slot</span>
                </button>
            </header>

            {slotStatus === 'requested' && (
                <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-sm text-amber-800 text-center">
                    Slot requested — waiting for counselor approval.
                </div>
            )}
            {isSlotApproved && approvedSlotDetails && slotTimeStatus === 'upcoming' && (
                <div className="bg-blue-50 border-b border-blue-200 px-4 py-2 text-sm text-blue-800 text-center">
                    Slot approved for {approvedSlotDetails.date} at {approvedSlotDetails.time}.
                </div>
            )}
            {isSlotApproved && approvedSlotDetails && slotTimeStatus === 'expired' && (
                <div className="bg-red-50 border-b border-red-200 px-4 py-2 text-sm text-red-800 text-center">
                    Your slot from {approvedSlotDetails.date} at {approvedSlotDetails.time} has ended. Please request a new slot.
                </div>
            )}
            {isSlotApproved && approvedSlotDetails && slotTimeStatus === 'active' && (
                <div className="bg-green-50 border-b border-green-200 px-4 py-3 text-sm text-green-800 flex flex-col md:flex-row justify-between items-center shadow-sm">
                    <span className="font-medium mb-2 md:mb-0">✓ Slot is active ({approvedSlotDetails.time}). You can now chat freely.</span>
                    <span className="font-bold flex items-center shadow-sm bg-white border border-green-300 px-3 py-1.5 rounded-lg text-green-700">
                        <Clock size={16} className="mr-2" /> Time left: {formatTimer(remainingTime)}
                    </span>
                </div>
            )}

            <main className="flex-1 p-4 overflow-y-auto max-w-4xl w-full mx-auto" style={{ height: 'calc(100vh - 140px)' }}>
                {loading ? (
                    <div className="flex justify-center items-center h-full text-gray-400">Loading messages...</div>
                ) : (
                    <div className="space-y-6">
                        {messages.map((message) => (
                            <div key={message.id} className={`flex flex-col ${message.sender === 'system'
                                ? 'items-center'
                                : message.sender === 'student'
                                    ? 'items-end'
                                    : 'items-start'
                                }`}>
                                {message.sender !== 'system' && (
                                    <span className="text-xs text-gray-400 mb-1 ml-1 mr-1">
                                        {message.sender === 'student' ? 'You' : message.sender === 'tutor' ? `Tutor (${message.senderName || 'Tutor'})` : 'Counselor'}
                                    </span>
                                )}
                                <div className={`rounded-2xl p-4 shadow-sm ${message.sender === 'system'
                                    ? 'bg-gray-100 text-gray-500 text-xs px-4 py-2 rounded-full max-w-[90%] text-center'
                                    : message.sender === 'student'
                                        ? 'max-w-[75%] bg-primary text-white rounded-br-sm'
                                        : 'max-w-[75%] bg-card border border-gray-100 text-gray-800 rounded-bl-sm'
                                    }`}>
                                    <p className="text-[15px] leading-relaxed">{message.text}</p>
                                    {message.sender !== 'system' && (
                                        <div className={`flex items-center mt-1 ${message.sender === 'student' ? 'justify-end text-blue-100' : 'justify-start text-gray-400'}`}>
                                            <span className="text-[10px] block mt-0.5">
                                                {formatTimestamp(message.createdAt)}
                                            </span>
                                            {message.sender === 'student' && (
                                                <CheckCheck size={14} className={`ml-1 mt-0.5 ${message.read ? 'text-[#34B7F1] drop-shadow-sm' : 'text-blue-200 opacity-80'}`} />
                                            )}
                                        </div>
                                    )}
                                </div>
                            </div>
                        ))}
                        <div ref={messagesEndRef} />
                    </div>
                )}
            </main>

            <footer className="bg-card border-t border-gray-100 p-4 sticky bottom-0">
                <form onSubmit={handleSend} className="max-w-4xl mx-auto flex items-center space-x-3">
                    <input
                        type="text"
                        value={input}
                        onChange={(e) => setInput(e.target.value)}
                        placeholder={!isInputEnabled ? "Chat is closed" : (counselorActive ? "Counselor opened the chat. You can reply..." : "Message your counselor...")}
                        disabled={!isInputEnabled}
                        className="flex-1 bg-background border border-gray-200 text-gray-800 px-5 py-3 rounded-full focus:outline-none focus:ring-2 focus:ring-primary focus:bg-white transition-all text-[15px] disabled:bg-gray-100 disabled:text-gray-400 disabled:cursor-not-allowed"
                    />
                    <button
                        type="submit"
                        disabled={!input.trim() || !isInputEnabled}
                        className="bg-primary text-white p-3 rounded-full hover:bg-secondary hover:text-primary disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-lg shadow-primary/20 flex-shrink-0"
                    >
                        <Send size={20} className="ml-1" />
                    </button>
                </form>
                {!isInputEnabled && slotTimeStatus !== 'upcoming' && (
                    <p className="text-center text-xs text-gray-400 mt-2">
                        Click Select Slot above to book an appointment with your counselor.
                    </p>
                )}
            </footer>

            {showSlotsModal && (
                <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
                    <div className="bg-card rounded-2xl p-6 w-full max-w-md shadow-xl border border-gray-100">
                        <div className="flex justify-between items-center mb-6">
                            <h3 className="font-bold text-xl text-gray-800">Available Slots</h3>
                            <button onClick={() => setShowSlotsModal(false)} className="text-gray-400 hover:text-gray-800">
                                <X size={20} />
                            </button>
                        </div>

                        {chatMetadata?.slotStatus === 'requested' && (
                            <div className="bg-amber-50 text-amber-800 p-3 rounded-lg text-sm border border-amber-100 mb-4">
                                Slot requested on <strong>{chatMetadata.requestedSlot?.date}</strong> at <strong>{chatMetadata.requestedSlot?.time}</strong>. Waiting for approval.
                            </div>
                        )}
                        {isSlotApproved && approvedSlotDetails && (
                            <div className="bg-green-50 text-green-800 p-3 rounded-lg text-sm border border-green-100 mb-4">
                                Approved slot: <strong>{approvedSlotDetails.date}</strong> at <strong>{approvedSlotDetails.time}</strong>
                            </div>
                        )}

                        <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-1">
                            {slots.filter(s => !s.isBooked).length === 0 ? (
                                <div className="text-center text-gray-500 py-6 bg-gray-50 rounded-xl border border-dashed border-gray-200">
                                    No slots available. Check back later.
                                </div>
                            ) : (
                                slots.filter(s => !s.isBooked).map(slot => (
                                    <div key={slot.id} className="flex items-center justify-between p-4 bg-background border border-gray-100 rounded-xl hover:border-primary/30 transition-colors">
                                        <div className="flex items-center space-x-3">
                                            <div className="bg-primary/10 p-2 rounded-lg text-primary">
                                                <Calendar size={20} />
                                            </div>
                                            <div>
                                                <p className="font-bold text-gray-800">{slot.date}</p>
                                                <p className="text-sm text-gray-500">{slot.time || slot.startTime}</p>
                                            </div>
                                        </div>
                                        <button
                                            onClick={() => handleSelectSlot(slot)}
                                            className="text-primary font-medium text-sm bg-primary/10 px-4 py-2 rounded-full hover:bg-primary hover:text-white transition-colors"
                                        >
                                            Request
                                        </button>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default ChatCounselor;