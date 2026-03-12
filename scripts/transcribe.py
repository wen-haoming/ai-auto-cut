#!/usr/bin/env python3
"""
faster-whisper 语音转写脚本
用法: python3 transcribe.py <audio_path> [--model <model_size>] [--language <lang>]

进度通过 stderr 输出 JSON 行（type=progress）
最终结果通过 stdout 输出完整 JSON
"""

import sys
import json
import argparse
import os
import time


def log_progress(percent, message=""):
    """输出进度信息到 stderr（JSON 行格式）"""
    info = {"type": "progress", "percent": percent, "message": message}
    sys.stderr.write(json.dumps(info, ensure_ascii=False) + "\n")
    sys.stderr.flush()


def log_error(message):
    """输出错误信息到 stderr"""
    info = {"type": "error", "message": message}
    sys.stderr.write(json.dumps(info, ensure_ascii=False) + "\n")
    sys.stderr.flush()


def main():
    parser = argparse.ArgumentParser(description="faster-whisper 语音转写")
    parser.add_argument("audio_path", nargs='?', default=None, help="音频文件路径（preload 模式下可省略）")
    parser.add_argument("--model", default="base", help="模型大小: tiny, base, small, medium, large-v3 (默认 base)")
    parser.add_argument("--language", default="zh", help="语言代码 (默认 zh)")
    parser.add_argument("--device", default="auto", help="设备: auto, cpu, cuda (默认 auto)")
    parser.add_argument("--preload", action="store_true", help="仅预加载模型，不执行转写")
    args = parser.parse_args()

    model_size = args.model
    language = args.language
    device = args.device
    preload_only = args.preload
    audio_path = args.audio_path

    # 非预加载模式下必须提供音频路径
    if not preload_only:
        if not audio_path:
            log_error("请提供音频文件路径")
            sys.exit(1)
        if not os.path.exists(audio_path):
            log_error(f"音频文件不存在: {audio_path}")
            sys.exit(1)
        file_size_mb = os.path.getsize(audio_path) / (1024 * 1024)
        log_progress(0, f"准备加载模型 {model_size}... (音频 {file_size_mb:.1f}MB)")
    else:
        log_progress(0, f"预加载模式：准备下载并加载模型 {model_size}...")

    try:
        from faster_whisper import WhisperModel
    except ImportError:
        log_error("faster-whisper 未安装，请运行: pip3 install faster-whisper")
        sys.exit(1)

    # 加载模型
    log_progress(5, f"正在加载 faster-whisper 模型 ({model_size})...")

    # macOS 上优先用 CPU（Apple Silicon 暂不支持 CUDA）
    if device == "auto":
        compute_type = "int8"
        device = "cpu"
    elif device == "cuda":
        compute_type = "float16"
    else:
        compute_type = "int8"
        device = "cpu"

    try:
        t0 = time.time()
        model = WhisperModel(model_size, device=device, compute_type=compute_type)
        load_time = time.time() - t0
    except Exception as e:
        log_error(f"模型加载失败: {str(e)}")
        sys.exit(1)

    log_progress(20, f"模型加载完成 (耗时 {load_time:.1f}s)")

    # 预加载模式：只加载模型就退出
    if preload_only:
        log_progress(100, f"模型 {model_size} 预加载完成 (耗时 {load_time:.1f}s)")
        result = {"preload": True, "model": model_size, "device": device, "load_time": round(load_time, 2)}
        print(json.dumps(result, ensure_ascii=False))
        return

    log_progress(20, "开始转写...")

    # 执行转写
    try:
        segments_iter, info = model.transcribe(
            audio_path,
            language=language,
            beam_size=5,
            vad_filter=True,         # 启用 VAD 过滤静音段
            vad_parameters=dict(
                min_silence_duration_ms=500,
            ),
        )

        duration = info.duration
        log_progress(25, f"音频时长: {duration:.1f}秒，语言: {info.language} (概率: {info.language_probability:.2f})")

        # 收集所有分段结果
        result_segments = []
        last_pct = 25

        for segment in segments_iter:
            seg_data = {
                "start": round(segment.start, 2),
                "end": round(segment.end, 2),
                "text": segment.text.strip(),
            }
            result_segments.append(seg_data)

            # 根据当前段的结束时间估算进度
            if duration > 0:
                pct = 25 + int((segment.end / duration) * 70)
                pct = min(pct, 95)
                if pct > last_pct + 3:  # 每增加3%才输出一次
                    log_progress(pct, f"已转写到 {segment.end:.1f}s / {duration:.1f}s")
                    last_pct = pct

    except Exception as e:
        log_error(f"转写失败: {str(e)}")
        sys.exit(1)

    log_progress(98, f"转写完成，共 {len(result_segments)} 个语音片段")

    # 拼接完整文本
    full_text = " ".join(seg["text"] for seg in result_segments)

    # 输出最终结果到 stdout（JSON 格式）
    result = {
        "text": full_text,
        "segments": result_segments,
        "language": info.language,
        "language_probability": round(info.language_probability, 3),
        "duration": round(duration, 2),
    }

    log_progress(100, "全部完成")

    # 最终结果输出到 stdout
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
