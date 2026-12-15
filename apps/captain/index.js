import { registerRootComponent } from 'expo';
import { configureCaptainFcmBackgroundHandling } from './src/services/directCaptainRideOffers';
import './src/services/onlinePresence';
import App from './App';

configureCaptainFcmBackgroundHandling();
registerRootComponent(App);
