import React from 'react'
import ReactDOM from 'react-dom/client'
import { ConfigProvider, theme } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import App from './App'
import './styles/index.css'
import '@xzdarcy/react-timeline-editor/dist/react-timeline-editor.css'
import './styles/timeline-editor.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ConfigProvider
      locale={zhCN}
      theme={{
        algorithm: theme.darkAlgorithm,
        token: {
          colorPrimary: '#29CCFF',
          colorBgBase: '#121212',
          colorBgContainer: '#252525',
          colorBgElevated: '#2A2A2A',
          colorBorder: '#333333',
          colorBorderSecondary: '#303030',
          colorText: '#FFFFFF',
          colorTextSecondary: 'rgba(255, 255, 255, 0.60)',
          colorTextTertiary: '#A1A1A1',
          colorSuccess: '#34C759',
          colorWarning: '#FF9F0A',
          colorError: '#FF453A',
          colorInfo: '#29CCFF',
          borderRadius: 4,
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
            borderRadius: 4,
            colorPrimary: '#FFFFFF',
            colorPrimaryHover: 'rgba(255, 255, 255, 0.90)',
            colorPrimaryActive: 'rgba(255, 255, 255, 0.75)',
            primaryColor: '#000000'
          },
          Input: {
            controlHeight: 26,
            fontSize: 12,
            borderRadius: 4
          },
          Select: {
            controlHeight: 26,
            fontSize: 12,
            borderRadius: 4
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
            borderRadiusLG: 8
          },
          Drawer: {
            fontSize: 12
          },
          Progress: {
            defaultColor: '#29CCFF'
          }
        }
      }}
    >
      <App />
    </ConfigProvider>
  </React.StrictMode>
)
