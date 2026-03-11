/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/renderer/**/*.{js,ts,jsx,tsx,html}', './index.html'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // NLE 主色 — 偏冷灰，不要太蓝
        brand: {
          DEFAULT: '#4A90D9',
          blue: '#4A90D9',
          purple: '#8B7EC8',
          green: '#4CAF7D',
          orange: '#D4853A'
        },
        // 面板层级 — 达芬奇风格深灰
        surface: {
          950: '#0D0D0D',
          900: '#141414',
          850: '#191919',
          800: '#1D1D1D',
          750: '#222222',
          700: '#2A2A2A',
          650: '#313131',
          600: '#3A3A3A',
          500: '#4A4A4A',
          400: '#5C5C5C'
        },
        text: {
          primary: '#D9D9D9',
          secondary: '#999999',
          muted: '#666666',
          dim: '#4A4A4A'
        },
        functional: {
          success: '#4CAF7D',
          warning: '#D4853A',
          error: '#CF4C4C',
          info: '#4A90D9'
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
        'brand-gradient': 'linear-gradient(135deg, #4A90D9, #4A90D9)'
      }
    }
  },
  plugins: [require('tailwindcss-animate')]
}
