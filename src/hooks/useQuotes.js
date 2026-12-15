import { useEffect, useState } from 'react';
import { collection, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { db } from '../firebase';

export default function useQuotes({ staff = false, scope = null }) {
  const [quotes, setQuotes] = useState([]);
  const { field, value } = scope || {};

  useEffect(() => {
    if (!staff && !value) return () => {};
    const quotesRef = collection(db, 'quotes');
    const q = staff
      ? query(quotesRef, orderBy('createdAt', 'desc'))
      : query(quotesRef, where(field, '==', value), where('status', 'in', ['Sent', 'Accepted']));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => setQuotes(snapshot.docs.map((docItem) => ({ id: docItem.id, ...docItem.data() }))),
      (error) => console.error('Unable to load quotes', error),
    );
    return () => {
      unsubscribe();
      setQuotes([]);
    };
  }, [staff, field, value]);

  return quotes;
}
