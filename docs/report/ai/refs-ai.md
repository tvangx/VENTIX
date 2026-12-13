# TÀI LIỆU THAM KHẢO (PHẦN TRÍ TUỆ NHÂN TẠO)

> _Ghi chú: Đánh số theo chuẩn IEEE theo thứ tự xuất hiện trong phần Trí tuệ nhân tạo (Chương 1 đến Chương 4). Khi ghép vào quyển đồ án chung, số thứ tự sẽ được đồng bộ lại với các chương khác._

### II. Bài báo khoa học, sách chuyên khảo và tài liệu kỹ thuật

[1] Y. A. Malkov và D. A. Yashunin, "Efficient and Robust Approximate Nearest Neighbor Search Using Hierarchical Navigable Small World Graphs," _IEEE Transactions on Pattern Analysis and Machine Intelligence_, tập 42, số 4, tr. 824–836, 2020.

[2] PostgreSQL Global Development Group, "PostgreSQL 16 Documentation: Chapter 12 Full Text Search," https://www.postgresql.org/docs/16/textsearch.html, và pgvector, "Open-source vector similarity search for Postgres," https://github.com/pgvector/pgvector (truy cập tháng 12/2026).

[3] Google AI for Developers, "Gemini API Documentation: Models and Embeddings," https://ai.google.dev/gemini-api/docs/models (truy cập tháng 12/2026).

[4] F. Ricci, L. Rokach và B. Shapira, _Recommender Systems Handbook_, ấn bản 3, Springer, 2022.

[5] G. Salton và C. Buckley, "Term-weighting approaches in automatic text retrieval," _Information Processing & Management_, tập 24, số 5, tr. 513–523, 1988.

[6] B. Sarwar, G. Karypis, J. Konstan và J. Riedl, "Item-based collaborative filtering recommendation algorithms," _Proceedings of the 10th International Conference on World Wide Web (WWW)_, tr. 285–295, 2001.

[7] D. Chen, S. L. Sain và K. Guo, "Data mining for the online retail industry: A case study of RFM model-based customer segmentation using data mining," _Journal of Database Marketing & Customer Strategy Management_, tập 19, số 3, tr. 197–208, 2012 (tập dữ liệu UCI Online Retail II, giấy phép CC BY 4.0, https://archive.ics.uci.edu/dataset/502/online+retail+ii).

[8] P. Lewis và cộng sự, "Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks," _Advances in Neural Information Processing Systems (NeurIPS)_, tập 33, tr. 9459–9474, 2020.

[9] G. V. Cormack, C. L. A. Clarke và S. Buettcher, "Reciprocal rank fusion outperforms condorcet and individual rank learning methods," _Proceedings of the 32nd International ACM SIGIR Conference on Research and Development in Information Retrieval_, tr. 758–759, 2009.

[10] OWASP Foundation, "OWASP Top 10 for Large Language Model Applications," https://genai.owasp.org/llm-top-10/ (truy cập tháng 12/2026).

### III. Bộ dữ liệu mở và nguồn công khai có giấy phép

[11] Wikidata Contributors, "Wikidata — Dữ liệu nghệ sĩ và thuộc tính thể loại âm nhạc (P136)," giấy phép CC0 1.0 Public Domain Dedication, https://www.wikidata.org/ (truy cập tháng 12/2026).

[12] Wikipedia Tiếng Việt, "Mô tả địa điểm tổ chức sự kiện tại Việt Nam," giấy phép CC BY-SA 4.0, https://vi.wikipedia.org/ (truy cập tháng 12/2026).

[13] NVIDIA, "Nemotron-Personas-Vietnam Dataset," giấy phép CC BY 4.0, https://huggingface.co/datasets/nvidia/Nemotron-Personas-Vietnam (truy cập tháng 12/2026).

### IV. Công cụ trí tuệ nhân tạo hỗ trợ

[14] Anthropic (Claude Code) và Google Antigravity (Gemini 4 Neon): hỗ trợ viết và rà soát mã nguồn phân hệ `services/ai`, soạn các bộ câu hỏi đánh giá tổng hợp có gắn cờ `synthetic = true`, hỗ trợ biên tập bản nháp báo cáo từ mã nguồn và báo cáo thực nghiệm thật, và đối chiếu tính nhất quán. Toàn bộ quá trình tham gia của AI được ghi nhận chi tiết trong nhật ký sử dụng AI (`docs/ai-log.md`).

_Ghi chú trách nhiệm tác giả:_ Các thành viên nhóm giữ vai trò quyết định thiết kế kiến trúc, lựa chọn phạm vi, trực tiếp chạy kiểm chứng thực tế trên giao diện, tự duyệt 50/50 câu đánh giá độ trung thực RAG, kiểm tra đối chiếu từng số liệu trong `evidence/claims.csv` và chịu trách nhiệm hoàn toàn về nội dung báo cáo cũng như khả năng giải trình trước hội đồng.
