import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, BookOpen } from "lucide-react";

const FEATURES = [
  {
    title: "苏格拉底式分步启发辅导",
    desc: "不直接抛出标准答案，而是围绕学生当前卡点拆解条件、提出恰当引导问题，陪伴学生独立推导出关键一步。",
  },
  {
    title: "KaTeX 规范公式与互动数学图形",
    desc: "内置专业数学公式排版引擎与 Mafs 交互式函数/几何绘图组件，在对话中直观演示坐标系、函数图像与几何关系。",
  },
  {
    title: "图片 / PDF / Word 多格式错题拆题",
    desc: "支持手机拍照、PDF 电子卷/扫描件与 Word（.docx）多文件上传；自动分离印刷题干与手写笔迹，原生解析 Word OMML 公式为 LaTeX。",
  },
  {
    title: "错题本与科学复习闭环",
    desc: "自动归档每道错题的来源、错因与订正过程，结合知识点图谱推送基础/进阶/挑战变式题，确保举一反三。",
  },
  {
    title: "四维个人学习记忆",
    desc: "持续沉淀知识薄弱点、典型错因习惯、有效讲解风格与学习节奏，让每次辅导都更了解学生本人。",
  },
  {
    title: "教师端智能题库与 AI 初审",
    desc: "支持批量导入试卷、六维教研 AI 初审、靶向 AI 修复并自动重审，完整保留审核历史记录与学生学情洞察报告。",
  },
];

const FAQS = [
  {
    q: "XY Tutor 适合哪些学生和老师使用？",
    a: "主要面向 K12 尤其是初中数学学习者，适用于日常作业答疑、试卷错题订正、章节查漏补缺与考前巩固；同时也为数学教师和教研团队提供题库批量导入、AI 初审与学生学情洞察。",
  },
  {
    q: "XY Tutor 和传统拍照搜题软件有什么区别？",
    a: "传统拍照搜题直接展示完整答案，容易流于抄写；XY Tutor 采用苏格拉底式启发教学，不直接抛答案，而是定位卡点、分步引导推导，并配合互动数学图形、错题复习闭环与四维学习记忆，帮助学生真正理解解题思路。",
  },
  {
    q: "XY Tutor 支持上传哪些格式的试卷和错题？",
    a: "支持手机拍照图片（JPG/PNG/WebP）、PDF 文档（含电子版与扫描件）以及 Microsoft Word（.docx）文档，并支持一次性选择多个文件批量上传与自动逐题拆分。",
  },
  {
    q: "试卷中的手写字迹和复杂数学公式能准确识别吗？",
    a: "系统针对数学试卷做了专项优化：拍照错题支持区分印刷题干与手写笔迹，Word 文档原生解析 OMML 公式为 LaTeX，PDF 遇到异常公式字体时会自动切换视觉识图，并提供公式实时预览与校对。",
  },
  {
    q: "如何注册或获取 XY Tutor 账号？",
    a: "XY Tutor 采用受邀制账号体系，学生与教师共用同一登录入口。首次使用请向管理员或授课教师获取邀请凭据，在激活页面完成设置即可开始学习。",
  },
];

export function About() {
  return (
    <div className="about-page">
      <header className="about-header">
        <div className="about-header-inner">
          <Link to="/" className="brand about-brand">
            <BookOpen size={24} />
            <span>XY Tutor</span>
          </Link>
          <nav className="about-nav" aria-label="页面导航">
            <a href="#features" className="text-link">
              核心能力
            </a>
            <a href="#compare" className="text-link">
              教学对比
            </a>
            <a href="#faq" className="text-link">
              常见问题
            </a>
            <Link to="/" className="button button-primary button-small">
              前往登录
              <ArrowRight size={14} />
            </Link>
          </nav>
        </div>
      </header>

      <main className="about-main">
        <section className="about-hero">
          <p className="about-eyebrow">K12 · 初中数学 · AI 个性化学伴</p>
          <h1>不止做对一道题，更要学明白。</h1>
          <p className="about-lead">
            XY Tutor 是一款面向 K12 与初中数学学习的 AI 苏格拉底式个性化学伴与错题辅导平台。我们拒绝直接抛出答案，而是通过分步启发对话、互动数学图形、多格式试卷拆题与四维学习记忆，帮助每一位学生把薄弱点真正转化为稳定能力。
          </p>
          <div className="about-hero-actions">
            <Link to="/" className="button button-primary">
              学生 / 教师登录入口
              <ArrowRight size={16} />
            </Link>
            <Link to="/activate" className="button button-outline">
              使用邀请码激活账号
            </Link>
          </div>
        </section>

        <section id="features" className="about-section">
          <h2>六大核心能力</h2>
          <div className="about-feature-grid">
            {FEATURES.map((item) => (
              <article key={item.title} className="about-card">
                <h3>{item.title}</h3>
                <p>{item.desc}</p>
              </article>
            ))}
          </div>
        </section>

        <section id="compare" className="about-section">
          <h2>XY Tutor 与传统拍照搜题工具的对比</h2>
          <div className="about-table-wrap">
            <table className="about-table">
              <thead>
                <tr>
                  <th>对比维度</th>
                  <th>传统拍照搜题工具</th>
                  <th>XY Tutor</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>核心教学方式</td>
                  <td>直接展示整段标准答案，容易流于抄写</td>
                  <td>苏格拉底式分步启发引导，定位卡点再鼓励独立推导</td>
                </tr>
                <tr>
                  <td>公式与图形</td>
                  <td>静态文本或截图为主</td>
                  <td>KaTeX 规范公式排版 + Mafs 交互式函数与几何图示</td>
                </tr>
                <tr>
                  <td>资料与错题输入</td>
                  <td>单张图片拍照为主</td>
                  <td>支持图片、PDF 扫描件/电子卷、Word（.docx）多文件批量拆题</td>
                </tr>
                <tr>
                  <td>个性化与复习</td>
                  <td>每次搜题彼此孤立</td>
                  <td>四维个人学习记忆 + 错题复习与自适应变式迁移闭环</td>
                </tr>
                <tr>
                  <td>教师与教研支持</td>
                  <td>面向个人单次查题</td>
                  <td>教师端题库六维 AI 初审、靶向修复重审与学情教育画像</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section id="faq" className="about-section">
          <h2>常见问题（FAQ）</h2>
          <dl className="about-faq-list">
            {FAQS.map((item) => (
              <div key={item.q} className="about-faq-item">
                <dt>{item.q}</dt>
                <dd>{item.a}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>

      <footer className="about-footer">
        <div className="about-footer-inner">
          <span>XY Tutor · 面向 K12 与初中数学的 AI 个性化学伴</span>
          <div className="about-footer-links">
            <Link to="/" className="text-link">
              <ArrowLeft size={14} style={{ verticalAlign: "-2px", marginRight: 4 }} />
              返回登录
            </Link>
            <a href="/llms.txt" className="text-link">
              llms.txt
            </a>
            <a href="/sitemap.xml" className="text-link">
              Sitemap
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
