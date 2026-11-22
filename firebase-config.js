import { initializeApp } from "https://www.gstatic.com/firebasejs/13.2.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/13.2.0/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/13.2.0/firebase-firestore.js";

// A configuração identifica o app web; não contém chave privada.
const firebaseConfig = {
    apiKey: "AIzaSyAwkDAbchQtnDiBK7trwcB1O3QJ8i53koo",
    authDomain: "index-93ebf.firebaseapp.com",
    projectId: "index-93ebf",
    storageBucket: "index-93ebf.firebasestorage.app",
    messagingSenderId: "1083621284969",
    appId: "1:1083621284969:web:23ca69f50d0a39aa2c56f8",
    measurementId: "G-FGN3RR4TEM"
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
