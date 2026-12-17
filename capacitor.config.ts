const serverUrl = process.env.CAPACITOR_SERVER_URL?.trim();

const config = {
  appId: 'com.cistek.erp',
  appName: "CISTek's ERP",
  webDir: 'dist',
  android: {
    allowMixedContent: true,
    backgroundColor: '#0f172a',
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_icon_config_sample',
      iconColor: '#2563eb',
    },
    SystemBars: {
      insetsHandling: 'disable',
      style: 'DARK',
    },
  },
  ...(serverUrl
    ? {
        server: {
          url: serverUrl,
          cleartext: serverUrl.startsWith('http://'),
        },
      }
    : {
        server: {
          androidScheme: 'http',
          cleartext: true,
        },
      }),
};

export default config;
