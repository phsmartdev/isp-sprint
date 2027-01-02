import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { SettingsLayout } from './features/settings/SettingsLayout';
import { lazy, Suspense, type ReactNode } from 'react';
import type { FeatureKey, Module } from '@isp/domain';
import { useAuth } from './auth/AuthProvider';
import { AppShell } from './components/layout/AppShell';
import { RoomShell } from './components/layout/RoomShell';
import { EmptyState, LoadingRows } from './components/ui/primitives';
import { LoginPage, ResetPasswordPage } from './pages/Login';
import { useMoneyHidden } from './lib/privacy';
const ReleaseHistoryPage = lazy(() => import('./pages/ReleaseHistory').then((m) => ({ default: m.ReleaseHistoryPage })));
const PeopleLayout = lazy(() => import('./pages/people/PeopleLayout').then((m) => ({ default: m.PeopleLayout })));
const MySpacePage = lazy(() => import('./pages/people/MySpace').then((m) => ({ default: m.MySpacePage })));
const PeopleProfilePage = lazy(() => import('./pages/people/Profile').then((m) => ({ default: m.ProfilePage })));
const PeopleConfigPage = lazy(() => import('./pages/people/AdminConfig').then((m) => ({ default: m.PeopleConfigPage })));
const PeoplePostPage = lazy(() => import('./pages/people/feed/PostPage').then((m) => ({ default: m.PostPage })));
const PeopleSavedPage = lazy(() => import('./pages/people/Saved').then((m) => ({ default: m.SavedPage })));
const PeopleCommunitiesPage = lazy(() => import('./pages/people/Communities').then((m) => ({ default: m.CommunitiesPage })));
const PeopleCommunityPage = lazy(() => import('./pages/people/CommunityPage').then((m) => ({ default: m.CommunityPage })));
const PeopleRecognitionPage = lazy(() => import('./pages/people/Recognition').then((m) => ({ default: m.RecognitionPage })));
const PeopleAdminAnnouncements = lazy(() => import('./pages/people/AdminAnnouncements').then((m) => ({ default: m.AdminAnnouncementsPage })));
const PeopleAdminRecognition = lazy(() => import('./pages/people/AdminRecognition').then((m) => ({ default: m.AdminRecognitionPage })));
const PeopleNotifications = lazy(() => import('./pages/people/Notifications').then((m) => ({ default: m.NotificationsPage })));
const PeopleMyReports = lazy(() => import('./pages/people/MyReports').then((m) => ({ default: m.MyReportsPage })));
const PeopleAdminModeration = lazy(() => import('./pages/people/AdminModeration').then((m) => ({ default: m.AdminModerationPage })));
const PeopleAdminPanel = lazy(() => import('./pages/people/AdminPanel').then((m) => ({ default: m.AdminPanelPage })));
const PeopleFeedHome = lazy(() => import('./pages/people/FeedHome').then((m) => ({ default: m.FeedHomePage })));
const PeopleMessages = lazy(() => import('./pages/people/Messages').then((m) => ({ default: m.MessagesPage })));
const PeopleAdminLayout = lazy(() => import('./pages/people/PeopleLayout').then((m) => ({ default: m.PeopleAdminLayout })));
const DevFeedbacks = lazy(() => import('./pages/people/dev/Feedbacks').then((m) => ({ default: m.FeedbacksPage })));
const DevFeedbackForm = lazy(() => import('./pages/people/dev/FeedbackForm').then((m) => ({ default: m.FeedbackFormPage })));
const DevFeedbackDetail = lazy(() => import('./pages/people/dev/FeedbackDetail').then((m) => ({ default: m.FeedbackDetailPage })));
const DevAdminPolicy = lazy(() => import('./pages/people/dev/AdminPolicy').then((m) => ({ default: m.AdminPolicyPage })));
const DevPeople = lazy(() => import('./pages/people/dev/People').then((m) => ({ default: m.DevPeoplePage })));
const DevRecord = lazy(() => import('./pages/people/dev/Record').then((m) => ({ default: m.RecordPage })));
// telas carregadas só quando abertas: o arquivo inicial fica pequeno e o sistema abre mais rápido
const EmailPage = lazy(() => import('./pages/email/Email').then((m) => ({ default: m.EmailPage })));
const MailboxesPage = lazy(() => import('./pages/email/Email').then((m) => ({ default: m.MailboxesPage })));
const AbmPage = lazy(() => import('./pages/marketing/Abm').then((m) => ({ default: m.AbmPage })));
const Abm360Page = lazy(() => import('./pages/marketing/Abm360').then((m) => ({ default: m.Abm360Page })));
const ProductPage = lazy(() => import('./pages/product/Product').then((m) => ({ default: m.ProductPage })));
const InterventionsPage = lazy(() => import('./pages/results/Interventions').then((m) => ({ default: m.InterventionsPage })));
const AnalysisPage = lazy(() => import('./pages/results/Analysis').then((m) => ({ default: m.AnalysisPage })));
const RitualsPage = lazy(() => import('./pages/results/Rituals').then((m) => ({ default: m.RitualsPage })));
const VacationsPage = lazy(() => import('./pages/results/Vacations').then((m) => ({ default: m.VacationsPage })));
const GamificationPage = lazy(() => import('./pages/results/Gamification').then((m) => ({ default: m.GamificationPage })));
const MyPointsPage = lazy(() => import('./pages/MyPoints').then((m) => ({ default: m.MyPointsPage })));
const PerformancePage = lazy(() => import('./pages/results/Performance').then((m) => ({ default: m.PerformancePage })));
const MeetingPage = lazy(() => import('./pages/results/Meeting').then((m) => ({ default: m.MeetingPage })));
const DecisionsPage = lazy(() => import('./pages/results/Decisions').then((m) => ({ default: m.DecisionsPage })));
const GoalsPage = lazy(() => import('./pages/performance/Goals').then((m) => ({ default: m.GoalsPage })));
const GestaoMobile = lazy(() => import('./gestao-mobile/MobileApp'));
const ApprovalPage = lazy(() => import('./pages/Approval').then((m) => ({ default: m.ApprovalPage })));
const ApprovalsPage = lazy(() => import('./pages/Approvals').then((m) => ({ default: m.ApprovalsPage })));
const HomePage = lazy(() => import('./pages/Home').then((m) => ({ default: m.HomePage })));
const LeadsPage = lazy(() => import('./pages/Leads').then((m) => ({ default: m.LeadsPage })));
const OpportunitiesPage = lazy(() => import('./pages/Opportunities').then((m) => ({ default: m.OpportunitiesPage })));
const NewOpportunityPage = lazy(() => import('./pages/OpportunityWorkspace').then((m) => ({ default: m.NewOpportunityPage })));
const PlannedDataPage = lazy(() => import('./pages/PlannedData').then((m) => ({ default: m.PlannedDataPage })));
const ObjectJourneysPage = lazy(() => import('./pages/ObjectJourneyBoard').then((m) => ({ default: m.ObjectJourneysPage })));
const OpportunityWorkspacePage = lazy(() => import('./pages/OpportunityWorkspace').then((m) => ({ default: m.OpportunityWorkspacePage })));
const BudgetMovementsPage = lazy(() => import('./pages/budget/Movements').then((m) => ({ default: m.BudgetMovementsPage })));
const BudgetPlanningPage = lazy(() => import('./pages/budget/Planning').then((m) => ({ default: m.BudgetPlanningPage })));
const BudgetPurchasesPage = lazy(() => import('./pages/budget/Resources').then((m) => ({ default: m.BudgetPurchasesPage })));
const BudgetToolsPage = lazy(() => import('./pages/budget/Resources').then((m) => ({ default: m.BudgetToolsPage })));
const BudgetIndicatorsPage = lazy(() => import('./pages/budget/Indicators').then((m) => ({ default: m.BudgetIndicatorsPage })));
const CustomersPage = lazy(() => import('./pages/Customers').then((m) => ({ default: m.CustomersPage })));
const CustomerDetailPage = lazy(() => import('./pages/CustomerDetail').then((m) => ({ default: m.CustomerDetailPage })));
const ActivitiesPage = lazy(() => import('./pages/Activities').then((m) => ({ default: m.ActivitiesPage })));
const ProjectsPage = lazy(() => import('./pages/projects/Projects').then((m) => ({ default: m.ProjectsPage })));
const TasksPage = lazy(() => import('./pages/tasks/Tasks').then((m) => ({ default: m.TasksPage })));
const MarketingStudioPage = lazy(() => import('./pages/marketing/MarketingStudio').then(m => ({default:m.MarketingStudioPage})));
const ReputationPage = lazy(() => import('./pages/marketing/reputation/RepHub').then(m => ({default:m.ReputationPage})));
const SeoHubPage = lazy(() => import('./pages/marketing/seo/SeoHub').then(m => ({default:m.SeoHubPage})));
const DigitalMarketingPage = lazy(() => import('./pages/marketing/MarketingDigital').then(m => ({default:m.DigitalMarketingPage})));
const EditorialCalendarPage = lazy(() => import('./pages/marketing/MarketingDigital').then(m => ({default:m.EditorialCalendarPage})));
const MarketingBoardRedirect = lazy(() => import('./pages/marketing/MarketingBoard').then((m) => ({ default: m.MarketingBoardRedirect })));
const BidPlanningPage = lazy(() => import('./pages/bids/BidPlanning').then((m) => ({ default: m.BidPlanningPage })));
const MyMindPage = lazy(() => import('./pages/MyMind').then((m) => ({ default: m.MyMindPage })));
const ProjectDetailPage = lazy(() => import('./pages/projects/ProjectDetail').then((m) => ({ default: m.ProjectDetailPage })));
const ReportsPage = lazy(() => import('./pages/Reports').then((m) => ({ default: m.ReportsPage })));
const IntelligencePage = lazy(() => import('./pages/Intelligence').then((m) => ({ default: m.IntelligencePage })));
const CampaignDetailPage = lazy(() => import('./pages/Campaigns').then((m) => ({ default: m.CampaignDetailPage })));
const CampaignsPage = lazy(() => import('./pages/Campaigns').then((m) => ({ default: m.CampaignsPage })));
const ContractsPage = lazy(() => import('./pages/contracts/Contracts').then((m) => ({ default: m.ContractsPage })));
const ContractDetailPage = lazy(() => import('./pages/contracts/ContractDetail').then((m) => ({ default: m.ContractDetailPage })));
const NewContractPage = lazy(() => import('./pages/contracts/NewContract').then((m) => ({ default: m.NewContractPage })));
const ArpDetailPage = lazy(() => import('./pages/contracts/ArpDetail').then((m) => ({ default: m.ArpDetailPage })));
const CustomerSuccessPage = lazy(() => import('./pages/cs/CustomerSuccess').then((m) => ({ default: m.CustomerSuccessPage })));
const CsFunnelPage = lazy(() => import('./pages/cs/CsFunnel').then((m) => ({ default: m.CsFunnelPage })));
const TeamPanelPage = lazy(() => import('./pages/results/TeamPanel').then((m) => ({ default: m.TeamPanelPage })));
const TeamPeoplePage = lazy(() => import('./pages/results/TeamHubs').then((m) => ({ default: m.TeamPeoplePage })));
const TeamTrackingPage = lazy(() => import('./pages/results/TeamHubs').then((m) => ({ default: m.TeamTrackingPage })));
const GiftsPage = lazy(() => import('./pages/Gifts').then((m) => ({ default: m.GiftsPage })));
const SupportPage = lazy(() => import('./features/support/Support').then((m) => ({ default: m.SupportPage })));
const JourneyPage = lazy(() => import('./pages/cs/Journey').then((m) => ({ default: m.JourneyPage })));
const JourneyViewDemoPage = lazy(() => import('./features/cs/journeyView').then((m) => ({ default: m.JourneyViewDemoPage })));
const KickoffPrintPage = lazy(() => import('./pages/cs/Journey').then((m) => ({ default: m.KickoffPrintPage })));
const PublicKickoffPage = lazy(() => import('./pages/cs/Journey').then((m) => ({ default: m.PublicKickoffPage })));
const PublicJourneyPage = lazy(() => import('./pages/cs/JourneyTrailTab').then((m) => ({ default: m.PublicJourneyPage })));
const PublicSurveyPage = lazy(() => import('./survey-portal/SurveyLanding').then((m) => ({ default: m.SurveyLandingPage })));
const SurveyPage = lazy(() => import('./pages/cs/Surveys').then((m) => ({ default: m.SurveyPage })));
const PublicNoticePage = lazy(() => import('./pages/PublicNotice').then((m) => ({ default: m.PublicNoticePage })));
const AbmBasics = lazy(() => import('./pages/playbooks/AbmBasics'));
const GamificationShow = lazy(() => import('./pages/playbooks/GamificationShow').then((m) => ({ default: m.GamificationShow })));
const InstitutionalPresentation = lazy(() => import('./pages/playbooks/Institutional').then((m) => ({ default: m.InstitutionalPresentation })));
/** link público da apresentação institucional (/a/:token): sem login, só leitura */
const PublicPresentation = lazy(() => import('./pages/playbooks/Institutional').then((m) => ({ default: function PublicPresentation() { const { token } = useParams(); return <m.InstitutionalPresentation publicToken={token} />; } })));
const TourPage = lazy(() => import('./pages/Tour').then((m) => ({ default: m.TourPage })));
const KpiBoardPage = lazy(() => import('./pages/KpiBoardPage').then((m) => ({ default: m.KpiBoardPage })));

/** Endereços antigos continuam funcionando (links, favoritos, avisos): vão para a aba certa mantendo os filtros. */
function GoTo({ to, aba }: { to: string; aba?: string }) {
  const loc = useLocation();
  const q = new URLSearchParams(loc.search);
  if (aba) q.set('aba', aba);
  const s = q.toString();
  return <Navigate replace to={`${to}${s ? `?${s}` : ''}${loc.hash}`} />;
}

const PlaybooksPage = lazy(() => import('./pages/playbooks/Library').then((m) => ({ default: m.PlaybooksPage })));
const PlaybookReaderPage = lazy(() => import('./pages/playbooks/Reader').then((m) => ({ default: m.PlaybookReaderPage })));
const PlaybookNewPage = lazy(() => import('./pages/playbooks/Editor').then((m) => ({ default: m.PlaybookNewPage })));
const PlaybookEditorPage = lazy(() => import('./pages/playbooks/Editor').then((m) => ({ default: m.PlaybookEditorPage })));
const PlaybookApprovePage = lazy(() => import('./pages/playbooks/Versions').then((m) => ({ default: m.PlaybookApprovePage })));
const PlaybookVersionsPage = lazy(() => import('./pages/playbooks/Versions').then((m) => ({ default: m.PlaybookVersionsPage })));

// Configurações carregam sob demanda: o código de cada tela só baixa quando ela é aberta
const AdminModules = lazy(() => import('./pages/admin/Modules').then((m) => ({ default: m.AdminModules })));
const AdminSalesBranches = lazy(() => import('./pages/admin/SalesBranches').then((m) => ({ default: m.AdminSalesBranches })));
const AdminGmailSettings = lazy(() => import('./pages/admin/GmailSettings').then((m) => ({ default: m.AdminGmailSettings })));
const AdminResultsSettings = lazy(() => import('./pages/admin/ResultsSettings').then((m) => ({ default: m.AdminResultsSettings })));
const ImportEnginePage = lazy(() => import('./pages/admin/import/ImportEngine').then((m) => ({ default: m.ImportEnginePage })));
const ImportTemplatePage = lazy(() => import('./pages/admin/import/ImportEngine').then((m) => ({ default: m.ImportTemplatePage })));
const ImportRunPage = lazy(() => import('./pages/admin/import/ImportEngine').then((m) => ({ default: m.ImportRunPage })));
const AdminAbmSettings = lazy(() => import('./pages/admin/AbmSettings').then((m) => ({ default: m.AdminAbmSettings })));
const AdminPerformanceSettings = lazy(() => import('./pages/admin/PerformanceSettings').then((m) => ({ default: m.AdminPerformanceSettings })));
const AdminContractComms = lazy(() => import('./pages/admin/ContractComms').then((m) => ({ default: m.AdminContractComms })));
const AdminContractResponsibilities = lazy(() => import('./pages/admin/ContractResponsibilities').then((m) => ({ default: m.AdminContractResponsibilities })));
const AdminWaTemplates = lazy(() => import('./pages/admin/WaTemplates').then((m) => ({ default: m.AdminWaTemplates })));
const AdminApprovalSettings = lazy(() => import('./pages/admin/ApprovalSettings').then((m) => ({ default: m.AdminApprovalSettings })));
const AdminOverview = lazy(() => import('./pages/admin/Admin').then((m) => ({ default: m.AdminOverview })));
const AdminUsers = lazy(() => import('./pages/admin/Admin').then((m) => ({ default: m.AdminUsers })));
const AdminAiAccess = lazy(() => import('./pages/admin/AiAccess').then((m) => ({ default: m.AdminAiAccess })));
const ApiAiPage = lazy(() => import('./pages/ApiDocs').then((m) => ({ default: m.ApiAiPage })));
const McpAuthorizePage = lazy(() => import('./pages/McpAuthorize').then((m) => ({ default: m.McpAuthorizePage })));
const AdminWebservice = lazy(() => import('./pages/admin/Webservice').then((m) => ({ default: m.AdminWebservice })));
const AcademyTrackPage = lazy(() => import('./pages/playbooks/academy/Learn').then((m) => ({ default: m.AcademyTrackPage })));
const AcademyLessonPage = lazy(() => import('./pages/playbooks/academy/Learn').then((m) => ({ default: m.AcademyLessonPage })));
const OrgChartPage = lazy(() => import('./pages/admin/OrgChart').then((m) => ({ default: m.OrgChartPage })));
const AcademyQuizPage = lazy(() => import('./pages/playbooks/academy/Quiz').then((m) => ({ default: m.AcademyQuizPage })));
const AcademyStudioPage = lazy(() => import('./pages/playbooks/academy/Studio').then((m) => ({ default: m.AcademyStudioPage })));
const AcademyEditorPage = lazy(() => import('./pages/playbooks/academy/Manage').then((m) => ({ default: m.AcademyEditorPage })));
const ApiDocsPage = lazy(() => import('./pages/playbooks/ApiDocs').then((m) => ({ default: m.ApiDocsPage })));
const AdminPlans = lazy(() => import('./pages/admin/Admin').then((m) => ({ default: m.AdminPlans })));
const WorkBoardPage = lazy(() => import('./pages/boards/WorkBoard').then((m) => ({ default: m.WorkBoardPage })));
const ManagementViewPage = lazy(() => import('./pages/boards/ManagementView').then((m) => ({ default: m.ManagementViewPage })));
const NotificationCenterPage = lazy(() => import('./pages/admin/NotificationCenter').then((m) => ({ default: m.NotificationCenterPage })));
const BoardsSettingsPage = lazy(() => import('./pages/admin/BoardsSettings').then((m) => ({ default: m.BoardsSettingsPage })));
const AdminSources = lazy(() => import('./pages/admin/Admin').then((m) => ({ default: m.AdminSources })));
const AdminLossReasons = lazy(() => import('./pages/admin/CrmLists').then((m) => ({ default: m.AdminLossReasons })));
const AdminItemUnits = lazy(() => import('./pages/admin/CrmLists').then((m) => ({ default: m.AdminItemUnits })));
const AdminIntegrations = lazy(() => import('./pages/admin/Admin').then((m) => ({ default: m.AdminIntegrations })));
const AdminSecurity = lazy(() => import('./pages/admin/Admin').then((m) => ({ default: m.AdminSecurity })));
const AdminBranding = lazy(() => import('./pages/admin/Admin').then((m) => ({ default: m.AdminBranding })));
const AdminLogs = lazy(() => import('./pages/admin/Admin').then((m) => ({ default: m.AdminLogs })));
const AdminJourneys = lazy(() => import('./pages/admin/Journeys').then((m) => ({ default: m.AdminJourneys })));
const AdminArea = lazy(() => import('./pages/admin/Area').then((m) => ({ default: m.AdminArea })));
const AdminViability = lazy(() => import('./pages/admin/Viability').then((m) => ({ default: m.AdminViability })));
const AdminFinancialStudio = lazy(() => import('./pages/admin/FinancialStudio').then((m) => ({ default: m.AdminFinancialStudio })));
const AdminModels = lazy(() => import('./pages/admin/Models').then((m) => ({ default: m.AdminModels })));
const AdminData = lazy(() => import('./pages/admin/DataAdmin').then((m) => ({ default: m.AdminData })));
const AdminCustomFields = lazy(() => import('./pages/admin/CustomFields').then((m) => ({ default: m.AdminCustomFields })));
const ProfilePage = lazy(() => import('./pages/admin/Profile').then((m) => ({ default: m.ProfilePage })));
const AdminCsSettings = lazy(() => import('./pages/admin/CsSettings').then((m) => ({ default: m.AdminCsSettings })));

function RequireAuth({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <LoadingRows />;
  if (!me) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return <>{children}</>;
}

/** Rota protegida pelo nível do módulo; a API também recusa. */
function Gate({ module, min, feature, children }: { module: Module; min?: 'proprio' | 'equipe' | 'total'; feature?: FeatureKey; children: ReactNode }) {
  const { can, feature: on } = useAuth();
  if (feature && !on(feature)) return <div className="card"><EmptyState title="Módulo não liberado" description="Esta área faz parte de um módulo que ainda não foi liberado para você. Fale com a gerência se precisar." /></div>;
  if (!can(module, min)) return <div className="card"><EmptyState title="Sem acesso a este módulo" description="Seu perfil não tem acesso a esta área. Fale com a gerência se precisar." /></div>;
  return <>{children}</>;
}

/** A Liderança do orçamento executa: abre em Movimentações e não tem Planejamento nem Demonstrativo. */
function BudgetHome({ indicators }: { indicators?: boolean }) {
  if (useAuth().me?.budgetRole === 'lideranca') return indicators ? <Navigate replace to="/orcamento" /> : <BudgetMovementsPage />;
  return indicators ? <BudgetIndicatorsPage /> : <BudgetPlanningPage />;
}

/** Usuário comum: o sistema. Perfil Relatórios: só a TV da sala. */
const Shell = () => (useAuth().me?.room ? <RoomShell /> : <AppShell />);

export function App() {
  // olhinho dos valores: redesenha as telas ao ocultar/mostrar (sem perder o estado)
  useMoneyHidden();
  return (
    <Suspense fallback={<div className="p-6"><LoadingRows rows={6} /></div>}>
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/k/:token" element={<PublicKickoffPage />} />
      <Route path="/j/:token" element={<PublicJourneyPage />} />
      <Route path="/p/:token" element={<PublicSurveyPage />} />
      <Route path="/u/:slug" element={<PublicSurveyPage />} />
      <Route path="/u/:slug/:key" element={<PublicSurveyPage />} />
      <Route path="/r/:token" element={<PublicNoticePage />} />
      <Route path="/a/:token" element={<Suspense fallback={null}><PublicPresentation /></Suspense>} />
      <Route path="/kickoff/:id/pdf" element={<Gate module="clientes"><KickoffPrintPage /></Gate>} />
      <Route path="/redefinir-senha" element={<ResetPasswordPage />} />
      <Route path="/mcp/autorizar" element={<RequireAuth><McpAuthorizePage /></RequireAuth>} />
      <Route path="/playbooks/abm-sem-complicacao" element={<RequireAuth><Suspense fallback={null}><AbmBasics /></Suspense></RequireAuth>} />
      <Route path="/playbooks/apresentacao-gamificacao" element={<RequireAuth><Suspense fallback={null}><GamificationShow /></Suspense></RequireAuth>} />
      <Route path="/playbooks/apresentacao-institucional" element={<RequireAuth><Suspense fallback={null}><InstitutionalPresentation /></Suspense></RequireAuth>} />
      <Route path="/gestao-mobile/*" element={<RequireAuth><Suspense fallback={null}><GestaoMobile /></Suspense></RequireAuth>} />
      <Route path="/tour" element={<RequireAuth><Suspense fallback={null}><TourPage /></Suspense></RequireAuth>} />
      <Route path="/painel/indicadores" element={<RequireAuth><Gate module="inteligencia"><KpiBoardPage /></Gate></RequireAuth>} />
      <Route element={<RequireAuth><Shell /></RequireAuth>}>
        <Route index element={<Gate module="inicio"><HomePage /></Gate>} />
        <Route path="versoes" element={<ReleaseHistoryPage />} />
        <Route path="dados-planejados" element={<Gate module="inicio"><PlannedDataPage /></Gate>} />
        <Route path="jornadas" element={<Gate module="inicio"><ObjectJourneysPage /></Gate>} />
        <Route path="jornadas/:id" element={<Gate module="inicio"><ObjectJourneysPage /></Gate>} />
        <Route path="pessoas" element={<Gate module="pessoas" feature="pessoas_cultura.experiencia"><PeopleLayout /></Gate>}>
          <Route index element={<PeopleFeedHome />} />
          <Route path="meu-espaco" element={<MySpacePage />} />
          <Route path="mensagens" element={<PeopleMessages />} />
          <Route path="mensagens/:id" element={<PeopleMessages />} />
          <Route path="perfil/:userId" element={<PeopleProfilePage />} />
          <Route path="publicacao/:id" element={<PeoplePostPage />} />
          <Route path="salvos" element={<PeopleSavedPage />} />
          <Route path="comunidades" element={<PeopleCommunitiesPage />} />
          <Route path="comunidades/:id" element={<PeopleCommunityPage />} />
          <Route path="reconhecimento" element={<PeopleRecognitionPage />} />
          <Route path="notificacoes" element={<PeopleNotifications />} />
          <Route path="denuncias" element={<PeopleMyReports />} />
          {/* Desempenho & Desenvolvimento (funcionalidade liberável) */}
          <Route path="desenvolvimento/feedbacks" element={<Gate module="pessoas" feature="pessoas_cultura.desenvolvimento"><DevFeedbacks /></Gate>} />
          <Route path="desenvolvimento/feedbacks/novo" element={<Gate module="pessoas" feature="pessoas_cultura.desenvolvimento"><DevFeedbackForm /></Gate>} />
          <Route path="desenvolvimento/feedbacks/:id" element={<Gate module="pessoas" feature="pessoas_cultura.desenvolvimento"><DevFeedbackDetail /></Gate>} />
          <Route path="desenvolvimento/pessoas" element={<Gate module="pessoas" feature="pessoas_cultura.desenvolvimento"><DevPeople /></Gate>} />
          <Route path="desenvolvimento/pessoas/:userId" element={<Gate module="pessoas" feature="pessoas_cultura.desenvolvimento"><DevRecord /></Gate>} />
          {/* toda a administração do módulo num lugar só */}
          <Route path="admin" element={<PeopleAdminLayout />}>
            <Route index element={null} />
            <Route path="painel" element={<PeopleAdminPanel />} />
            <Route path="moderacao" element={<PeopleAdminModeration />} />
            <Route path="comunicados" element={<PeopleAdminAnnouncements />} />
            <Route path="reconhecimentos" element={<PeopleAdminRecognition />} />
            <Route path="configuracoes" element={<PeopleConfigPage />} />
            <Route path="politicas" element={<Gate module="pessoas" feature="pessoas_cultura.desenvolvimento"><DevAdminPolicy /></Gate>} />
          </Route>
        </Route>
        <Route path="leads" element={<Gate module="leads"><LeadsPage /></Gate>} />
        <Route path="opportunities" element={<Gate module="oportunidades"><OpportunitiesPage /></Gate>} />
        <Route path="pipeline" element={<Navigate to="/opportunities" replace />} />
        <Route path="opportunities/new" element={<Gate module="oportunidades"><NewOpportunityPage /></Gate>} />
        <Route path="opportunities/:id" element={<Gate module="oportunidades"><OpportunityWorkspacePage /></Gate>} />
        <Route path="opportunities/:id/aprovacao" element={<ApprovalPage />} />
        <Route path="aprovacoes" element={<ApprovalsPage />} />
        <Route path="customers" element={<Gate module="clientes" feature="crm.contas"><CustomersPage /></Gate>} />
        <Route path="customers/:id" element={<Gate module="clientes"><CustomerDetailPage /></Gate>} />
        <Route path="sucesso" element={<Gate module="clientes" feature="crm.sucesso_cliente"><CustomerSuccessPage /></Gate>} />
        <Route path="sucesso/funil" element={<Gate module="clientes" feature="crm.sucesso_cliente"><CsFunnelPage /></Gate>} />
        <Route path="sucesso/contas/:id" element={<Gate module="clientes" feature="crm.sucesso_cliente"><CustomerDetailPage area="cs" /></Gate>} />
        <Route path="sucesso/jornadas/:id" element={<Gate module="clientes" feature="crm.sucesso_cliente"><JourneyPage /></Gate>} />
        <Route path="sucesso/jornada/teste" element={<Gate module="clientes" feature="crm.sucesso_cliente"><JourneyViewDemoPage /></Gate>} />
        <Route path="sucesso/pesquisas/:id" element={<Gate module="clientes" feature="crm.sucesso_cliente"><SurveyPage /></Gate>} />
        <Route path="activities" element={<Gate module="atividades" feature="crm.atividades"><ActivitiesPage /></Gate>} />
        <Route path="tarefas" element={<Gate module="atividades" feature="projetos.tarefas"><TasksPage /></Gate>} />
        <Route path="projetos" element={<Gate module="projetos"><ProjectsPage /></Gate>} />
        <Route path="desempenho/metas" element={<GoTo to="/times/metas" />} />
        <Route path="times/metas" element={<Gate module="desempenho"><GoalsPage /></Gate>} />
        <Route path="times" element={<Gate module="resultados"><TeamPanelPage /></Gate>} />
        <Route path="times/acompanhamento" element={<Gate module="resultados"><TeamTrackingPage /></Gate>} />
        <Route path="times/pessoas" element={<TeamPeoplePage />} />
        <Route path="times/organograma" element={<Suspense fallback={<LoadingRows rows={6} />}><OrgChartPage /></Suspense>} />
        <Route path="times/intervencoes" element={<GoTo to="/times/acompanhamento" aba="intervencoes" />} />
        <Route path="times/intervencoes/:id/analise" element={<Gate module="resultados"><AnalysisPage /></Gate>} />
        <Route path="times/rituais" element={<GoTo to="/times/acompanhamento" aba="rituais" />} />
        <Route path="apoio" element={<SupportPage />} />
        <Route path="playbooks" element={<Suspense fallback={<LoadingRows rows={6} />}><PlaybooksPage /></Suspense>} />
        <Route path="playbooks/api" element={<Suspense fallback={<LoadingRows rows={6} />}><ApiDocsPage /></Suspense>} />
        <Route path="playbooks/academia/trilhas/:id" element={<Suspense fallback={<LoadingRows rows={6} />}><AcademyTrackPage /></Suspense>} />
        <Route path="playbooks/academia/trilhas/:id/prova" element={<Suspense fallback={<LoadingRows rows={6} />}><AcademyQuizPage /></Suspense>} />
        <Route path="playbooks/academia/trilhas/:id/aulas/:lessonId" element={<Suspense fallback={<LoadingRows rows={6} />}><AcademyLessonPage /></Suspense>} />
        <Route path="playbooks/academia/estudio" element={<Suspense fallback={<LoadingRows rows={6} />}><AcademyStudioPage /></Suspense>} />
        <Route path="playbooks/academia/gestao/:id" element={<Suspense fallback={<LoadingRows rows={6} />}><AcademyEditorPage /></Suspense>} />
        <Route path="playbooks/novo" element={<Suspense fallback={<LoadingRows rows={6} />}><PlaybookNewPage /></Suspense>} />
        <Route path="playbooks/:id" element={<Suspense fallback={<LoadingRows rows={6} />}><PlaybookReaderPage /></Suspense>} />
        <Route path="playbooks/:id/editar" element={<Suspense fallback={<LoadingRows rows={6} />}><PlaybookEditorPage /></Suspense>} />
        <Route path="playbooks/:id/versoes" element={<Suspense fallback={<LoadingRows rows={6} />}><PlaybookVersionsPage /></Suspense>} />
        <Route path="playbooks/:id/aprovar/:versionId" element={<Suspense fallback={<LoadingRows rows={6} />}><PlaybookApprovePage /></Suspense>} />
        <Route path="brindes" element={<GiftsPage />} />
        <Route path="quadro/comercial" element={<Gate module="atividades" feature="crm.quadro_tarefas"><WorkBoardPage /></Gate>} />
        <Route path="quadro/sucesso_cliente" element={<Gate module="atividades" feature="crm.quadro_sucesso"><WorkBoardPage /></Gate>} />
        <Route path="quadro/produto" element={<Gate module="atividades" feature="produto.quadro_tarefas"><WorkBoardPage /></Gate>} />
        <Route path="quadro/marketing" element={<Gate module="campanhas" feature="marketing.quadro"><WorkBoardPage /></Gate>} />
        <Route path="quadro/gestao" element={<Gate module="atividades"><ManagementViewPage /></Gate>} />
        <Route path="marketing/trafego" element={<Gate module="campanhas" feature="marketing.studio"><Gate module="campanhas" feature="marketing.trafego"><MarketingStudioPage /></Gate></Gate>} />
        <Route path="marketing/studio" element={<Gate module="campanhas" feature="marketing.studio"><MarketingStudioPage /></Gate>} />
        <Route path="marketing/digital/reputacao" element={<Gate module="campanhas" feature="marketing.digital"><ReputationPage /></Gate>} />
        <Route path="marketing/digital/seo" element={<Gate module="campanhas" feature="marketing.seo"><SeoHubPage /></Gate>} />
        <Route path="marketing/digital" element={<Gate module="campanhas" feature="marketing.digital"><DigitalMarketingPage /></Gate>} />
        <Route path="marketing/calendario" element={<Gate module="campanhas" feature="marketing.quadro"><EditorialCalendarPage /></Gate>} />
        <Route path="marketing/quadro" element={<Gate module="campanhas" feature="marketing.quadro"><MarketingBoardRedirect /></Gate>} />
        <Route path="times/ferias" element={<GoTo to="/times/pessoas" aba="ferias" />} />
        <Route path="times/gamificacao" element={<GoTo to="/times/pessoas" aba="gamificacao" />} />
        <Route path="meus-pontos" element={<MyPointsPage />} />
        <Route path="times/performance" element={<GoTo to="/times/pessoas" aba="performance" />} />
        <Route path="times/rituais/reunioes/:id" element={<Gate module="resultados"><MeetingPage /></Gate>} />
        <Route path="times/decisoes" element={<GoTo to="/times/acompanhamento" aba="decisoes" />} />
        <Route path="resultados" element={<Navigate to="/times" replace />} />
        <Route path="email" element={<Gate module="email"><EmailPage /></Gate>} />
        <Route path="email/caixas" element={<Gate module="email"><MailboxesPage /></Gate>} />
        <Route path="abm" element={<Gate module="clientes" feature="marketing.abm"><AbmPage /></Gate>} />
        <Route path="abm/contas/:id" element={<Gate module="clientes" feature="marketing.abm"><Abm360Page /></Gate>} />
        <Route path="produto" element={<Gate module="inicio" feature="produto.catalogo"><ProductPage /></Gate>} />
        <Route path="projetos/:id" element={<Gate module="projetos"><ProjectDetailPage /></Gate>} />
        <Route path="licitacoes/projetos/:id/planejamento" element={<Gate module="oportunidades"><BidProjectGate><BidPlanningPage /></BidProjectGate></Gate>} />
        <Route path="reports" element={<Gate module="relatorios" feature="relatorios.comercial"><ReportsPage /></Gate>} />
        <Route path="intelligence" element={<Gate module="inteligencia"><IntelligencePage /></Gate>} />
        <Route path="mymind" element={<Suspense fallback={<LoadingRows rows={6} />}><MyMindPage /></Suspense>} />
        <Route path="integracao-ia" element={<Suspense fallback={<LoadingRows rows={6} />}><ApiAiPage /></Suspense>} />
        <Route path="campaigns" element={<Gate module="campanhas"><CampaignsPage /></Gate>} />
        <Route path="campaigns/:id" element={<Gate module="campanhas"><CampaignDetailPage /></Gate>} />
        <Route path="contracts" element={<Gate module="contratos"><ContractsPage /></Gate>} />
        <Route path="orcamento" element={<Gate module="orcamento" feature="orcamento.planejamento"><BudgetHome /></Gate>} />
        <Route path="orcamento/recursos" element={<Gate module="orcamento" feature="orcamento.recursos"><BudgetToolsPage /></Gate>} />
        <Route path="orcamento/ferramentas" element={<Navigate replace to="/orcamento/recursos?tipo=equipamento" />} />
        <Route path="orcamento/softwares" element={<Navigate replace to="/orcamento/recursos?tipo=software" />} />
        <Route path="orcamento/contratos" element={<Navigate replace to="/orcamento/recursos?tipo=contratos" />} />
        <Route path="orcamento/compras" element={<Gate module="orcamento" feature="orcamento.recursos"><BudgetPurchasesPage /></Gate>} />
        <Route path="orcamento/indicadores" element={<Gate module="orcamento" feature="orcamento.planejamento"><BudgetHome indicators /></Gate>} />
        <Route path="contracts/new" element={<Gate module="contratos"><NewContractPage /></Gate>} />
        <Route path="contracts/atas/:id" element={<Gate module="contratos" feature="contratos.atas"><ArpDetailPage /></Gate>} />
        <Route path="contracts/:id" element={<Gate module="contratos"><ContractDetailPage /></Gate>} />
        <Route path="settings/profile" element={<Suspense fallback={<div className="card"><LoadingRows rows={6} /></div>}><ProfilePage /></Suspense>} />
        <Route path="settings" element={<Gate module="configuracoes" min="total"><SettingsLayout /></Gate>}>
          <Route index element={<AdminOverview />} />
          <Route path="users" element={<AdminUsers />} />
          <Route path="plans" element={<AdminPlans />} />
          <Route path="journeys" element={<AdminJourneys />} />
          <Route path="stages" element={<Navigate to="/settings/journeys" replace />} />
          <Route path="area" element={<AdminArea />} />
          <Route path="viability" element={<EconGate><AdminViability /></EconGate>} />
          <Route path="financial-studio" element={<EconGate><AdminFinancialStudio /></EconGate>} />
          <Route path="modelos" element={<AdminModels />} />
          <Route path="instructions" element={<Navigate to="/settings/modelos?aba=instrucao" replace />} />
          <Route path="email" element={<Navigate to="/settings/modelos?aba=emails" replace />} />
          <Route path="data" element={<AdminData />} />
          <Route path="importacao" element={<ImportEnginePage />} />
          <Route path="importacao/modelos/:id" element={<ImportTemplatePage />} />
          <Route path="importacao/execucoes/:id" element={<ImportRunPage />} />
          <Route path="fields" element={<AdminCustomFields />} />
          <Route path="contracts" element={<Navigate to="/settings/modulos?cfg=contratos" replace />} />
          <Route path="approvals" element={<AdminApprovalSettings />} />
          <Route path="whatsapp" element={<AdminWaTemplates />} />
          <Route path="contratos-responsabilidades" element={<AdminContractResponsibilities />} />
          <Route path="contratos-comunicacao" element={<AdminContractComms />} />
          <Route path="customer-success" element={<AdminCsSettings />} />
          <Route path="desempenho" element={<AdminPerformanceSettings />} />
          <Route path="resultados" element={<AdminResultsSettings />} />
          <Route path="abm" element={<AdminAbmSettings />} />
          <Route path="gmail" element={<AdminGmailSettings />} />
          <Route path="modulos" element={<AdminModules />} />
          <Route path="filiais" element={<AdminSalesBranches />} />
          <Route path="proposals" element={<Navigate to="/settings/modelos?aba=propostas" replace />} />
          <Route path="contract-templates" element={<Navigate to="/settings/modelos?aba=contratos" replace />} />
          <Route path="sources" element={<AdminSources />} />
          <Route path="motivos-perda" element={<AdminLossReasons />} />
          <Route path="medidas" element={<AdminItemUnits />} />
          <Route path="quadros" element={<BoardsSettingsPage />} />
          <Route path="integrations" element={<AdminIntegrations />} />
          <Route path="webservice" element={<AdminWebservice />} />
          <Route path="ia" element={<AdminAiAccess />} />
          <Route path="notifications" element={<Navigate to="/settings/notificacoes" replace />} />
          <Route path="notificacoes" element={<NotificationCenterPage />} />
          <Route path="security" element={<AdminSecurity />} />
          <Route path="branding" element={<AdminBranding />} />
          <Route path="logs" element={<AdminLogs />} />
        </Route>
        <Route path="*" element={<div className="card"><EmptyState title="Esta página não existe" description="Confira o endereço ou volte para o início." /></div>} />
      </Route>
    </Routes>
    </Suspense>
  );
}

/** Projeto de licitação é uma funcionalidade do CRM que a empresa liga ou desliga (Configurações → Permissões → Módulos e liberação). */
function BidProjectGate({ children }: { children: ReactNode }) {
  const { feature } = useAuth();
  if (feature('crm.projeto_licitacao')) return <>{children}</>;
  return (
    <section className="card p-5">
      <h2 className="text-md font-bold text-ink">Projeto de licitação desligado</h2>
      <p className="mt-1 text-sm text-muted">Esta funcionalidade do CRM não está liberada na empresa. Quem administra liga em Configurações → Permissões → Módulos e liberação, no módulo CRM. Os projetos já criados continuam guardados.</p>
    </section>
  );
}

/** Viabilidade econômica é uma funcionalidade do CRM que a empresa liga ou desliga (Configurações → Permissões → Módulos e liberação). */
function EconGate({ children }: { children: ReactNode }) {
  const { feature } = useAuth();
  if (feature('crm.viabilidade')) return <>{children}</>;
  return (
    <section className="card p-5">
      <h2 className="text-md font-bold text-ink">Viabilidade econômica desligada</h2>
      <p className="mt-1 text-sm text-muted">Esta funcionalidade do CRM não está liberada na empresa. Quem administra liga em Configurações → Permissões → Módulos e liberação, no módulo CRM.</p>
    </section>
  );
}
