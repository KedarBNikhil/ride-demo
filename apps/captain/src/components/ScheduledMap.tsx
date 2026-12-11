import React, { forwardRef, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import MapView from 'react-native-maps';
import { darkMapStyle, lightMapStyle } from './lightMapStyle';

const isNight = () => {
  const hour = new Date().getHours();
  return hour < 6 || hour >= 18;
};

export const ScheduledMap = forwardRef<MapView, React.ComponentProps<typeof MapView>>((props, ref) => {
  const [night, setNight] = useState(isNight);

  useEffect(() => {
    const refresh = () => setNight(isNight());
    const timer = setInterval(refresh, 30000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => { clearInterval(timer); subscription.remove(); };
  }, []);

  return <MapView {...props} ref={ref} customMapStyle={night ? darkMapStyle : lightMapStyle} />;
});
