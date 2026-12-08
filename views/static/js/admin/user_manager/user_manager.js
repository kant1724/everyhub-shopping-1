/**
 * 회원 관리 (Vue 3) — MDBootstrap / Bootstrap / jQuery 미사용
 *
 * 기존 동작 유지:
 *  - 담당자(매니저) 지정: 휴대폰번호로 조회해 연결
 *  - 선택한 회원에게 SMS 발송 (전송 전 확인)
 *
 * 목록은 서버사이드로 100건씩 페이징한다.
 * (selectAllUser 에 pageSize/pageOffset 을 보내면 LIMIT ... OFFSET 으로 잘라 주고,
 *  전체 건수는 같은 응답의 totalCnt 로 함께 온다)
 *
 * 문자 발송 대상 선택은 지금 화면에 있는 페이지 안에서만 고른다.
 * 다른 페이지의 회원 정보는 브라우저에 없으므로 페이지를 옮기면 선택은 초기화된다.
 *
 * 엑셀 다운로드
 *  - 전체 다운로드: 지금 적용된 검색 조건에 맞는 회원 전부 (검색 안 했으면 전체 회원).
 *    화면은 100건씩만 들고 있으므로 서버에서 1000건씩 끊어 다시 받아 모은다.
 *  - 선택 다운로드: 현재 페이지에서 체크한 회원만.
 *
 * 회원명 · 전화번호 검색도 서버에서 처리한다. 목록이 페이지 단위로만
 * 내려오기 때문에 브라우저에서 거르면 현재 페이지 안에서만 찾게 된다.
 */
(function () {
    const ctx = pageContext();
    const PAGE_SIZE = 100;
    const EXPORT_CHUNK = 1000;
    const EXCEL_HEADER = ['회원번호', '이름', '휴대폰', '성별', '생년월일', '우편번호',
                          '주소', '상세주소', '담당자', '담당자 휴대폰'];

    function toExcelRow(r) {
        return {
            '회원번호': r.userNo,
            '이름': r.userNm || '',
            '휴대폰': r.telno || '',
            '성별': r.gender || '',
            '생년월일': r.dateOfBirth || '',
            '우편번호': r.zipNo || '',
            '주소': r.addressMain || '',
            '상세주소': r.addressDetail || '',
            '담당자': r.managerNm || '',
            '담당자 휴대폰': r.managerTelno || ''
        };
    }

    function writeExcel(list, fileName) {
        const wb = XLSX.utils.book_new();
        const ws = XLSX.utils.json_to_sheet(list.map(toExcelRow), { header: EXCEL_HEADER });
        XLSX.utils.book_append_sheet(wb, ws, '회원목록');
        XLSX.writeFile(wb, fileName);
    }

    function today() {
        const d = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate());
    }

    const app = Vue.createApp({
        data() {
            return {
                userNo: ctx.userNo,
                adminYn: ctx.adminYn,
                rows: [],          // 현재 페이지의 회원만 담는다
                total: 0,          // 조건에 맞는 전체 회원 수 (서버가 알려준다)
                loading: true,
                // 입력 중인 검색어. 조회 버튼을 눌러야 applied 로 옮겨간다
                filter: { userNm: '', telno: '' },
                // 실제로 서버에 보낸 검색 조건 (페이지를 넘겨도 유지된다)
                applied: { userNm: '', telno: '' },
                page: 1,
                pageSize: PAGE_SIZE,
                selected: {},
                managerModal: false,
                managerTarget: null,
                managerTelno: '',
                smsModal: false,
                smsSubject: '',
                smsContent: '',
                sending: false,
                exporting: false
            };
        },
        computed: {
            selectedTelnos() {
                return this.rows.filter((r) => this.selected[r.userNo]).map((r) => r.telno);
            },
            allChecked() {
                return this.rows.length > 0 && this.rows.every((r) => this.selected[r.userNo]);
            },
            searching() {
                return this.applied.userNm !== '' || this.applied.telno !== '';
            }
        },
        methods: {
            async load(reset) {
                if (reset) this.page = 1;
                this.loading = true;
                this.selected = {};

                const res = await apiPostFull('/user/selectAllUser', {
                    pageSize: this.pageSize,
                    pageOffset: (this.page - 1) * this.pageSize,
                    userNm: this.applied.userNm,
                    telno: this.applied.telno
                });

                this.rows = res.ret || [];
                this.total = res.totalCnt || 0;
                this.loading = false;
            },

            /**
             * 조회. 전화번호는 숫자만 남겨서 보낸다 — 가입할 때 TELNO 에
             * 구분자 없이 저장되므로 '010-1234' 로는 아무것도 걸리지 않는다.
             */
            async search() {
                this.applied = {
                    userNm: String(this.filter.userNm || '').trim(),
                    telno: String(this.filter.telno || '').replace(/[^0-9]/g, '')
                };
                await this.load(true);
            },

            async resetSearch() {
                this.filter = { userNm: '', telno: '' };
                this.applied = { userNm: '', telno: '' };
                await this.load(true);
            },

            toggleAll(e) {
                const next = e.target.checked;
                const sel = {};
                if (next) this.rows.forEach((r) => { sel[r.userNo] = true; });
                this.selected = sel;
            },

            async goPage(p) {
                this.page = p;
                window.scrollTo({ top: 0, behavior: 'smooth' });
                await this.load(false);
            },

            /* ================= 엑셀 ================= */

            /** 적용된 검색 조건에 맞는 회원 전체 */
            async exportAll() {
                if (this.exporting) return;
                this.exporting = true;
                try {
                    const all = [];
                    let expected = 0;
                    for (let offset = 0; ; offset += EXPORT_CHUNK) {
                        const res = await apiPostFull('/user/selectAllUser', {
                            pageSize: EXPORT_CHUNK,
                            pageOffset: offset,
                            userNm: this.applied.userNm,
                            telno: this.applied.telno
                        });
                        const chunk = (res && res.ret) || [];
                        if (offset === 0) expected = res.totalCnt || 0;
                        all.push(...chunk);
                        if (chunk.length < EXPORT_CHUNK) break;
                    }
                    // 중간에 요청이 실패하면 빈 배열이 와서 루프가 일찍 끝난다.
                    // 일부만 담긴 파일을 전체인 것처럼 내주지 않도록 건수를 맞춰 본다.
                    if (all.length < expected) {
                        alert('회원 목록을 모두 불러오지 못했습니다. 잠시 후 다시 시도하세요.');
                        return;
                    }
                    if (all.length === 0) { alert('내려받을 회원이 없습니다.'); return; }
                    writeExcel(all, 'user_list_' + today() + '.xlsx');
                } finally {
                    this.exporting = false;
                }
            },

            /** 현재 페이지에서 체크한 회원만 */
            exportSelected() {
                const picked = this.rows.filter((r) => this.selected[r.userNo]);
                if (picked.length === 0) { alert('다운로드할 회원을 선택하세요.'); return; }
                writeExcel(picked, 'user_list_selected_' + today() + '.xlsx');
            },

            openManager(r) {
                this.managerTarget = r;
                this.managerTelno = '';
                this.managerModal = true;
            },

            async saveManager() {
                if (isNull(this.managerTelno)) { alert('휴대폰 번호를 입력하세요.'); return; }
                const ret = await apiPost('/admin/user_manager/updateManagerNo', {
                    userNo: this.managerTarget.userNo,
                    managerTelno: this.managerTelno
                });
                if (ret === 'not ok') {
                    alert('해당 휴대폰 번호로 등록된 매니저가 없습니다.');
                    return;
                }
                alert('업데이트가 완료되었습니다.');
                this.managerModal = false;
                await this.load(true);
            },

            openSms() {
                if (this.selectedTelnos.length === 0) { alert('문자를 보낼 회원을 선택하세요.'); return; }
                this.smsSubject = '';
                this.smsContent = '';
                this.smsModal = true;
            },

            async sendSms() {
                if (isNull(this.smsContent)) { alert('내용을 입력하세요.'); return; }
                if (!confirm('문자메세지를 전송하시겠습니까?')) return;
                if (this.sending) return;
                this.sending = true;
                await apiPost('/admin/user_manager/sendSMS', {
                    smsSubject: this.smsSubject,
                    smsContent: this.smsContent,
                    smsTelno: this.selectedTelnos.join(';')
                });
                this.sending = false;
                alert('문자가 정상적으로 발송되었습니다.');
                this.smsModal = false;
            }
        },
        async mounted() { await this.load(true); }
    });

    registerLayout(app);
    app.config.compilerOptions.delimiters = ['[[', ']]'];
    app.mount('#user_mgr_app');
})();
