/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/renderer/**/*.{js,ts,jsx,tsx,html}', './index.html'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // Ant Design 5.x 官方品牌色
        brand: {
          DEFAULT: '#1677FF',
          blue: '#1677FF',
          purple: '#722ED1',
          green: '#52C41A',
          orange: '#FA8C16'
        },
        // 面板层级 — 使用 CSS 变量，支持 light/dark 切换
        surface: {
          950: 'var(--color-surface-950)',
          900: 'var(--color-surface-900)',
          850: 'var(--color-surface-850)',
          800: 'var(--color-surface-800)',
          750: 'var(--color-surface-750)',
          700: 'var(--color-surface-700)',
          650: 'var(--color-surface-650)',
          600: 'var(--color-surface-600)',
          500: 'var(--color-surface-500)',
          400: 'var(--color-surface-400)'
        },
        text: {
          primary: 'var(--color-text-primary)',
          secondary: 'var(--color-text-secondary)',
          muted: 'var(--color-text-muted)',
          dim: 'var(--color-text-dim)'
        },
        functional: {
          success: '#52C41A',
          warning: '#FAAD14',
          error: '#FF4D4F',
          info: '#1677FF'
        }
      },
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', '"PingFang SC"', '"Segoe UI"', 'system-ui', 'sans-serif'],
        mono: ['"SF Mono"', '"Menlo"', '"Monaco"', 'monospace']
      },
      fontSize: {
        '2xs': ['11px', '16px'],
        'xs': ['12px', '16px'],
        'sm': ['13px', '18px'],
        'base': ['14px', '20px'],
        'lg': ['16px', '22px']
      },
      spacing: {
        '0.75': '3px',
        '1.25': '5px'
      },
      borderRadius: {
        'sm': '3px',
        'DEFAULT': '4px',
        'md': '5px',
        'lg': '6px'
      },
      backgroundImage: {
        'brand-gradient': 'linear-gradient(135deg, #1677FF, #4096FF)'
      }
    }
  },
  plugins: [require('tailwindcss-animate')]
}
