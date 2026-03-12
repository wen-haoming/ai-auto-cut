import React from 'react'
import ReactDOM from 'react-dom/client'
import { ConfigProvider, theme } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import App from './App'
import './styles/index.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ConfigProvider
      locale={zhCN}
      theme={{
        algorithm: theme.darkAlgorithm,
        token: {
          colorPrimary: '#1677FF',
          colorBgBase: '#141414',
          colorBgContainer: '#1F1F1F',
          colorBgElevated: '#252525',
          colorBorder: '#303030',
          colorBorderSecondary: '#252525',
          colorText: 'rgba(255, 255, 255, 0.88)',
          colorTextSecondary: 'rgba(255, 255, 255, 0.65)',
          colorTextTertiary: 'rgba(255, 255, 255, 0.45)',
          colorSuccess: '#52C41A',
          colorWarning: '#FAAD14',
          colorError: '#FF4D4F',
          colorInfo: '#1677FF',
          borderRadius: 3,
          fontSize: 12,
          fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", system-ui, sans-serif',
          controlHeight: 28,
          controlHeightSM: 22,
          controlHeightLG: 32
        },
        components: {
          Button: {
            controlHeight: 26,
            controlHeightSM: 22,
            fontSize: 12,
            borderRadius: 3
          },
          Input: {
            controlHeight: 26,
            fontSize: 12,
            borderRadius: 3
          },
          Select: {
            controlHeight: 26,
            fontSize: 12,
            borderRadius: 3
          },
          Switch: {
            trackHeight: 16,
            trackMinWidth: 28,
            handleSize: 12
          },
          Tabs: {
            fontSize: 12,
            horizontalItemPaddingSM: '4px 0'
          },
          Modal: {
            borderRadiusLG: 6
          },
          Drawer: {
            fontSize: 12
          },
          Progress: {
            defaultColor: '#1677FF'
          }
        }
      }}
    >
      <App />
    </ConfigProvider>
  </React.StrictMode>
)
