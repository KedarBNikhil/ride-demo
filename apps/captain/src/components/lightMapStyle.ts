import type { MapStyleElement } from 'react-native-maps';

export const lightMapStyle: MapStyleElement[] = [
  { elementType: 'geometry', stylers: [{ color: '#f5f5f5' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#616161' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#f5f5f5' }] },
  { featureType: 'administrative', elementType: 'geometry', stylers: [{ color: '#dadada' }] },
  { featureType: 'poi', elementType: 'geometry', stylers: [{ color: '#eeeeee' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#dcebd7' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#ffffff' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#e2e2e2' }] },
  { featureType: 'transit', elementType: 'geometry', stylers: [{ color: '#e5e5e5' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#c9e1ed' }] },
  { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#678895' }] },
];

export const darkMapStyle: MapStyleElement[] = [
  { elementType: 'geometry', stylers: [{ color: '#1d2c3b' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#a9bdc9' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#172635' }] },
  { featureType: 'administrative', elementType: 'geometry', stylers: [{ color: '#526778' }] },
  { featureType: 'poi', elementType: 'geometry', stylers: [{ color: '#283d48' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#233f3b' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#384f60' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#50677a' }] },
  { featureType: 'transit', elementType: 'geometry', stylers: [{ color: '#314858' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#102a39' }] },
  { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#84a9bd' }] },
];
