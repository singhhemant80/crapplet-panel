---
title: How to choose a GPU server for AI and machine learning
description: What matters when choosing a GPU server for AI training, LLM inference, rendering or video — GPU memory, GPU type, CPU, RAM, storage and cost.
category: Servers
date: 2027-01-01
cta: gpu
---
GPUs do thousands of calculations in parallel, which is exactly what neural networks, 3D rendering and video processing need. But GPU servers vary enormously in price and capability. Here's how to pick the right one.

## Start with your workload

- **Inference** — running a trained model (chatbots, image generation, speech-to-text, recommendations). Needs enough GPU memory to hold the model and fast response times.
- **Fine-tuning** — adapting an existing model to your data. Needs more memory than inference, for hours to days at a time.
- **Training from scratch** — very demanding; usually multiple high-end GPUs for long periods.
- **Rendering and video** — Blender, Unreal, video transcoding. Benefits from many GPU cores and good drivers for your software.

## GPU memory (VRAM) matters most

If a model doesn't fit in GPU memory, it either won't run or runs painfully slowly. As a rough guide for large language models:

| Model size | Approx. VRAM needed (16-bit) | With 4-bit quantisation |
|---|---|---|
| 7–8B parameters | ~16 GB | ~6 GB |
| 13–14B | ~28 GB | ~10 GB |
| 32–34B | ~70 GB | ~20 GB |
| 70B | ~140 GB | ~40 GB |

Add extra room for the context window and batch size. Fine-tuning needs considerably more memory than inference.

## Types of GPUs

- **Data-centre GPUs** (such as NVIDIA H100, A100 and L40S) — large memory (40–80 GB), built to run flat-out 24/7, fast interconnects for multi-GPU work. Best for training and large models.
- **Workstation and consumer-class GPUs** (such as RTX cards) — excellent price per performance for inference, smaller models, rendering and development.

## Don't forget the rest of the server

- **CPU** — enough cores to feed the GPU with data; data loading is a common bottleneck.
- **RAM** — at least as much system memory as total GPU memory is a good rule.
- **Storage** — fast NVMe for datasets and checkpoints; models and datasets are large.
- **Network** — important if you download big datasets or serve an API to many users.

## Cloud GPU vs your own hardware

Renting GPU servers lets you start immediately, pay only while you use them and switch GPU types as your needs change. Buying makes sense only if you'll keep GPUs busy most of the time for years — and then you can [colocate](/blog/what-is-colocation.html) them in a data centre.

## Software checklist

- NVIDIA drivers and CUDA versions that match your framework (PyTorch, TensorFlow, JAX).
- Docker with the NVIDIA Container Toolkit makes environments reproducible.
- For serving LLMs, tools such as vLLM, Ollama or Text Generation Inference make deployment much easier.

## Why location matters

If your users or data are in India, a GPU server in India means lower latency for real-time inference, INR billing and data that stays in the country. Our [GPU servers](/gpu-server.html) are hosted in India. Tell us the model you want to run and we'll suggest a configuration.
