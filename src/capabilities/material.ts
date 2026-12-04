import type { KecApiClient, MaterialKind } from '../clients/api-client'
import { scopedName } from '../fixtures/data-ns'

/**
 * 会话素材：素材类能力（知识库草稿、查重）的前置条件。
 *
 * 这些能力在需求里写明「上传素材 → 解析 → 生成」，不带素材直接发指令，
 * 产品只会回「请先上传素材」。那不是缺陷，是用例漏了前置条件。
 *
 * 素材内容用代码内生成的定长文本，不依赖仓库里的大文件，也不落盘。
 *
 * 归属说明：原在 src/fixtures/ 下，实为「素材上传」协议层（接口路径、MIME、会话复用语义），
 * 现归 src/capabilities/。除查重外，知识库草稿（KB-01）等任何素材类能力都可以直接复用。
 */

/** 一份最小但语义完整的成果正文，供知识库草稿/查重解析 */
export const SAMPLE_MATERIAL_TEXT = `成果名称：面向 5G 专网的边缘算力调度平台
成果类型：能力和产品开发类解决方案
技术领域：5G 通信、边缘计算、云网融合

一、成果概述
本成果面向 5G 专网场景下的边缘算力调度问题，提出一套轻量化的算力编排引擎，
在基站侧就近完成业务分流与算力分配，降低端到端时延，提升专网资源利用率。

二、解决的问题
1. 5G 专网中基站与边缘节点算力分布不均，业务高峰时局部拥塞。
2. 传统集中式调度依赖回传链路，端到端时延难以稳定控制在 20 毫秒以内。
3. 多租户场景下缺乏细粒度的算力隔离与配额管理。

三、技术方案
采用两级调度架构：中心侧负责全局算力规划与配额下发，边缘侧负责毫秒级实时调度。
通过引入轻量级容器运行时与算力感知路由，实现业务在边缘节点间的动态迁移。

四、应用情况
已在三个省级分公司完成试点部署，覆盖智能制造、智慧港口两类典型场景，
试点期间平均端到端时延下降百分之三十七，边缘资源利用率提升百分之二十二。
`

export interface Material {
  name: string
  mimeType: string
  buffer: Buffer
  kind: MaterialKind
}

/** 生成一份可上传的文本素材（默认走 document 分支；文件名带本轮命名空间，重复跑不互相覆盖） */
export function textMaterial(
  name = scopedName('kec-material-fixture.txt'),
  text = SAMPLE_MATERIAL_TEXT
): Material {
  return {
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from(text, 'utf8'),
    kind: 'document'
  }
}

/**
 * 上传素材并返回 inputArtifactId。
 *
 * 上传成功后 conversationId 由服务端分配；素材类 run 应复用该会话，
 * 否则素材与对话对不上，后端仍会认为「未收到素材」。
 */
export async function uploadMaterial(
  api: KecApiClient,
  material: Material = textMaterial()
): Promise<{ inputArtifactId: string; conversationId: string }> {
  const uploaded = await api.uploadMaterial(
    { name: material.name, mimeType: material.mimeType, buffer: material.buffer },
    material.kind
  )
  return { inputArtifactId: uploaded.inputArtifactId, conversationId: uploaded.conversationId }
}
