export type UserState =
  | 'main'
  | 'biblioteca'
  | 'docs'
  | 'docs_drca'
  | 'docs_cae'
  | 'curso'
  | 'curso_superior'
  | 'curso_medio'
  | 'curso_eng_comp'
  | 'curso_bach_adm'
  | 'curso_lic_fis'
  | 'curso_grad_tce'
  | 'curso_eng_civil'
  | 'curso_medio_adm_proeja'
  | 'curso_medio_edificacoes'
  | 'curso_medio_eletroeletronica'
  | 'curso_medio_eletromecanica'
  | 'curso_medio_informatica'
  | 'curso_medio_logistica'
  | 'links'
  | 'editais'
  | 'ru'
  | 'suporte'
  | 'suporte_confirmacao'
  | 'avaliacao_1'
  | 'avaliacao_2'
  | 'avaliacao_3'
  | 'avaliacao_4'
  | 'avaliacao_5'
  | 'encerrado'

export interface MenuOption {
  key: string
  label: string
}

export interface MenuDefinition {
  title: string
  prompt: string
  options: MenuOption[]
  footer?: string
}
