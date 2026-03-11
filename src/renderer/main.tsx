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
          colorPrimary: '#4A90D9',
          colorBgBase: '#141414',
          colorBgContainer: '#1D1D1D',
          colorBgElevated: '#222222',
          colorBorder: '#2A2A2A',
          colorBorderSecondary: '#222222',
          colorText: '#D9D9D9',
          colorTextSecondary: '#999999',
          colorTextTertiary: '#666666',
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
            defaultColor: '#4A90D9'
          }
        }
      }}
    >
      <App />
    </ConfigProvider>
  </React.StrictMode>
)
