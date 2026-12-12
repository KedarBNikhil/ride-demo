import { useFonts, NotoSansTelugu_400Regular, NotoSansTelugu_700Bold, NotoSansTelugu_800ExtraBold } from '@expo-google-fonts/noto-sans-telugu';
import { PlusJakartaSans_400Regular, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold } from '@expo-google-fonts/plus-jakarta-sans';
import { lazy, Suspense, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import './src/config/appVariant';
import { getProductionConfigStatus } from './src/config/productionConfig';
import { ProductionConfigurationErrorScreen } from './src/components/ProductionConfigurationErrorScreen';
import { LaunchPreviewGate } from './src/components/LaunchPreviewGate';
import { configureCrashReporting } from './src/services/crashReporting';

const CustomerAppNavigator = lazy(async () => {
  const module = await import('./src/navigation/CustomerAppNavigator');
  return { default: module.CustomerAppNavigator };
});

configureCrashReporting();

export default function App() {
  const [productionConfigStatus, setProductionConfigStatus] = useState(getProductionConfigStatus);
  const [fontsLoaded] = useFonts({
    PlusJakartaSans: PlusJakartaSans_400Regular,
    'PlusJakartaSans-Medium': PlusJakartaSans_500Medium,
    'PlusJakartaSans-SemiBold': PlusJakartaSans_600SemiBold,
    'PlusJakartaSans-Bold': PlusJakartaSans_700Bold,
    'PlusJakartaSans-ExtraBold': PlusJakartaSans_800ExtraBold,
    NotoSansTelugu: NotoSansTelugu_400Regular,
    'NotoSansTelugu-Bold': NotoSansTelugu_700Bold,
    'NotoSansTelugu-ExtraBold': NotoSansTelugu_800ExtraBold,
  });
  if (!productionConfigStatus.ok) return <ProductionConfigurationErrorScreen onRetry={() => setProductionConfigStatus(getProductionConfigStatus())} />;
  if (!fontsLoaded) return null;
  return <SafeAreaProvider><StatusBar style="light" /><LaunchPreviewGate><Suspense fallback={null}><CustomerAppNavigator /></Suspense></LaunchPreviewGate></SafeAreaProvider>;
}
