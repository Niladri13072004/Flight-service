// Import the functions you need from the SDKs you need
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import { getAuth, GoogleAuthProvider } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
const firebaseConfig = {
  apiKey: "AIzaSyAOuOVvDgsNqCTX357_F-jmGMa_xZ_eFc0",
  authDomain: "airline-booking-b7761.firebaseapp.com",
  projectId: "airline-booking-b7761",
  storageBucket: "airline-booking-b7761.firebasestorage.app",
  messagingSenderId: "249991218581",
  appId: "1:249991218581:web:b2e2fd39bfa21cc24be29c"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);

const auth = getAuth(app);
const provider = new GoogleAuthProvider();

export { auth, provider}