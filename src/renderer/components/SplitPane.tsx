import { useCallback, useRef, useState, useEffect, type ReactNode, type CSSProperties } from 'react'

export interface SplitPaneProps {
  /** 分割方向：horizontal = 左右, vertical = 上下 */
  direction?: 'horizontal' | 'vertical'
  /** 第一个面板的初始尺寸（像素） */
  defaultSize?: number
  /** 第一个面板的最小尺寸（像素） */
  minSize?: number
  /** 第一个面板的最大尺寸（像素） */
  maxSize?: number
  /** 分隔条宽度/高度（像素），默认 5 */
  gutterSize?: number
  /** 第一个面板内容 */
  first: ReactNode
  /** 第二个面板内容 */
  second: ReactNode
  /** 外层额外 className */
  className?: string
  /** 外层额外 style */
  style?: CSSProperties
  /** 尺寸变化回调 */
  onSizeChange?: (size: number) => void
  /** 第一个面板是否可见 */
  firstVisible?: boolean
  /** 反转布局：first 面板在右侧/下侧，second 在左侧/上侧 */
  reversed?: boolean
}

export function SplitPane({
  direction = 'horizontal',
  defaultSize = 200,
  minSize = 100,
  maxSize = 600,
  gutterSize = 5,
  first,
  second,
  className = '',
  style,
  onSizeChange,
  firstVisible = true,
  reversed = false
}: SplitPaneProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState(defaultSize)
  const isDraggingRef = useRef(false)

  // 当 defaultSize 外部变化时同步（仅初始化场景）
  useEffect(() => {
    setSize(defaultSize)
  }, [defaultSize])

  const isHorizontal = direction === 'horizontal'

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      isDraggingRef.current = true

      const startPos = isHorizontal ? e.clientX : e.clientY
      const startSize = size

      const handleMouseMove = (e: MouseEvent) => {
        if (!isDraggingRef.current) return
        const currentPos = isHorizontal ? e.clientX : e.clientY
        // reversed 模式下拖拽方向取反
        const delta = reversed
          ? startPos - currentPos
          : currentPos - startPos

        // 动态计算 maxSize：不超过容器尺寸 - gutterSize - 最小剩余空间
        const container = containerRef.current
        let effectiveMax = maxSize
        if (container) {
          const containerSize = isHorizontal
            ? container.getBoundingClientRect().width
            : container.getBoundingClientRect().height
          effectiveMax = Math.min(maxSize, containerSize - gutterSize - 80)
        }

        const newSize = Math.max(minSize, Math.min(effectiveMax, startSize + delta))
        setSize(newSize)
        onSizeChange?.(newSize)
      }

      const handleMouseUp = () => {
        isDraggingRef.current = false
        document.removeEventListener('mousemove', handleMouseMove)
        document.removeEventListener('mouseup', handleMouseUp)
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
      }

      document.addEventListener('mousemove', handleMouseMove)
      document.addEventListener('mouseup', handleMouseUp)
      document.body.style.cursor = isHorizontal ? 'col-resize' : 'row-resize'
      document.body.style.userSelect = 'none'
    },
    [size, isHorizontal, minSize, maxSize, gutterSize, onSizeChange, reversed]
  )

  // 如果第一个面板不可见，只渲染第二个面板
  if (!firstVisible) {
    return (
      <div
        ref={containerRef}
        className={`flex ${isHorizontal ? 'flex-row' : 'flex-col'} ${className}`}
        style={style}
      >
        <div className="flex-1 overflow-hidden">{second}</div>
      </div>
    )
  }

  // 固定尺寸面板
  const fixedPanel = (
    <div
      className="shrink-0 overflow-hidden"
      style={{
        [isHorizontal ? 'width' : 'height']: `${size}px`
      }}
    >
      {first}
    </div>
  )

  // 弹性面板
  const flexPanel = (
    <div className="flex-1 overflow-hidden">{second}</div>
  )

  // 分隔条
  const gutter = (
    <div
      className={`
        shrink-0 relative flex items-center justify-center
        ${isHorizontal ? 'cursor-col-resize' : 'cursor-row-resize'}
        group
      `}
      style={{
        [isHorizontal ? 'width' : 'height']: `${gutterSize}px`
      }}
      onMouseDown={handleMouseDown}
    >
      {/* 可视指示器 — 居中于 gutter */}
      <div
        className={`
          absolute rounded-full transition-colors duration-150
          ${isHorizontal
            ? 'w-[1px] h-8 left-1/2 -translate-x-1/2 top-1/2 -translate-y-1/2'
            : 'h-[1px] w-8 top-1/2 -translate-y-1/2 left-1/2 -translate-x-1/2'
          }
          bg-transparent group-hover:bg-brand-blue/50 group-active:bg-brand-blue/80
        `}
      />
      {/* 扩大热区 — 鼠标更容易捕获 */}
      <div
        className={`
          absolute
          ${isHorizontal
            ? 'w-[11px] h-full left-1/2 -translate-x-1/2'
            : 'h-[11px] w-full top-1/2 -translate-y-1/2'
          }
        `}
      />
    </div>
  )

  return (
    <div
      ref={containerRef}
      className={`flex ${isHorizontal ? 'flex-row' : 'flex-col'} ${className}`}
      style={style}
    >
      {reversed ? (
        <>
          {flexPanel}
          {gutter}
          {fixedPanel}
        </>
      ) : (
        <>
          {fixedPanel}
          {gutter}
          {flexPanel}
        </>
      )}
    </div>
  )
}

/**
 * 百分比模式的分割面板 — 用于上下分割等需要按比例的场景
 */
export interface SplitPanePercentProps {
  /** 分割方向 */
  direction?: 'horizontal' | 'vertical'
  /** 第一个面板初始百分比 (0-100) */
  defaultPercent?: number
  /** 第一个面板的最小百分比 */
  minPercent?: number
  /** 第一个面板的最大百分比 */
  maxPercent?: number
  /** 分隔条尺寸（像素） */
  gutterSize?: number
  /** 分隔条额外 className（用于背景色等） */
  gutterClassName?: string
  /** 第一个面板内容 */
  first: ReactNode
  /** 第二个面板内容 */
  second: ReactNode
  /** 外层 className */
  className?: string
  /** 外层 style */
  style?: CSSProperties
  /** 百分比变化回调 */
  onPercentChange?: (percent: number) => void
}

export function SplitPanePercent({
  direction = 'vertical',
  defaultPercent = 50,
  minPercent = 20,
  maxPercent = 80,
  gutterSize = 5,
  gutterClassName = '',
  first,
  second,
  className = '',
  style,
  onPercentChange
}: SplitPanePercentProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [percent, setPercent] = useState(defaultPercent)
  const isDraggingRef = useRef(false)

  const isHorizontal = direction === 'horizontal'

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      isDraggingRef.current = true

      const startPos = isHorizontal ? e.clientX : e.clientY
      const startPercent = percent

      const handleMouseMove = (e: MouseEvent) => {
        if (!isDraggingRef.current) return
        const container = containerRef.current
        if (!container) return
        const containerSize = isHorizontal
          ? container.getBoundingClientRect().width
          : container.getBoundingClientRect().height
        if (containerSize <= 0) return

        const currentPos = isHorizontal ? e.clientX : e.clientY
        const deltaPercent = ((currentPos - startPos) / containerSize) * 100
        const newPercent = Math.max(minPercent, Math.min(maxPercent, startPercent + deltaPercent))
        setPercent(newPercent)
        onPercentChange?.(newPercent)
      }

      const handleMouseUp = () => {
        isDraggingRef.current = false
        document.removeEventListener('mousemove', handleMouseMove)
        document.removeEventListener('mouseup', handleMouseUp)
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
      }

      document.addEventListener('mousemove', handleMouseMove)
      document.addEventListener('mouseup', handleMouseUp)
      document.body.style.cursor = isHorizontal ? 'col-resize' : 'row-resize'
      document.body.style.userSelect = 'none'
    },
    [percent, isHorizontal, minPercent, maxPercent, onPercentChange]
  )

  return (
    <div
      ref={containerRef}
      className={`flex ${isHorizontal ? 'flex-row' : 'flex-col'} ${className}`}
      style={style}
    >
      {/* 第一个面板 */}
      <div
        className="shrink-0 overflow-hidden"
        style={{
          [isHorizontal ? 'width' : 'height']: `calc(${percent}% - ${gutterSize / 2}px)`
        }}
      >
        {first}
      </div>

      {/* 分隔条 — 居中显示 */}
      <div
        className={`
          shrink-0 relative flex items-center justify-center ${gutterClassName}
          ${isHorizontal ? 'cursor-col-resize' : 'cursor-row-resize'}
          group
        `}
        style={{
          [isHorizontal ? 'width' : 'height']: `${gutterSize}px`
        }}
        onMouseDown={handleMouseDown}
      >
        {/* 可视指示器 */}
        <div
          className={`
            absolute rounded-full transition-colors duration-150
            ${isHorizontal
              ? 'w-[1px] h-8 left-1/2 -translate-x-1/2 top-1/2 -translate-y-1/2'
              : 'h-[1px] w-8 top-1/2 -translate-y-1/2 left-1/2 -translate-x-1/2'
            }
            bg-transparent group-hover:bg-brand-blue/50 group-active:bg-brand-blue/80
          `}
        />
        {/* 扩大热区 */}
        <div
          className={`
            absolute
            ${isHorizontal
              ? 'w-[11px] h-full left-1/2 -translate-x-1/2'
              : 'h-[11px] w-full top-1/2 -translate-y-1/2'
            }
          `}
        />
      </div>

      {/* 第二个面板 */}
      <div
        className="flex-1 overflow-hidden"
      >
        {second}
      </div>
    </div>
  )
}
