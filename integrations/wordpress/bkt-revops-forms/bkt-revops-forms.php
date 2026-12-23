<?php
/**
 * Plugin Name: BKT RevOps Forms
 * Description: Envia os formulários de contato do site (formulários do tema, Contact Form 7, Elementor Pro, WPForms e Gravity Forms) para o CRM BKT RevOps. O contato entra como lead ou já como oportunidade na etapa configurada no RevOps.
 * Version: 1.7.0
 * Author: BKT Soluções e Tecnologia
 * Requires at least: 5.8
 * Requires PHP: 7.4
 * License: Proprietário
 * Text Domain: bkt-revops-forms
 */

if (!defined('ABSPATH')) exit;

final class BKT_RevOps_Forms {
	const OPT = 'bkt_revops_forms';
	const LOG = 'bkt_revops_forms_log';
	const QUEUE = 'bkt_revops_forms_queue';
	const CRON = 'bkt_revops_forms_retry';
	const SEEN = 'bkt_revops_forms_seen';
	/** Campos do CRM que o RevOps entende (o que vier diferente vai para as anotações do contato). */
	const TARGETS = ['nome' => 'Nome de quem preencheu', 'empresa' => 'Empresa (nome da conta)', 'cnpj' => 'CNPJ / CPF', 'email' => 'E-mail', 'telefone' => 'Telefone / WhatsApp', 'cidade' => 'Cidade', 'setor' => 'Setor (público ou privado)', 'mensagem' => 'Mensagem', 'interesse' => 'Interesse (serviço)', 'assunto' => 'Assunto', 'notas' => 'Anotações (como está)', 'ignorar' => 'Não enviar'];
	const SOURCES = ['tema' => 'Formulário do tema', 'cf7' => 'Contact Form 7', 'elementor' => 'Elementor', 'wpforms' => 'WPForms', 'gravity' => 'Gravity Forms'];

	public static function init() {
		add_action('init', [__CLASS__, 'remember_utm']);
		add_action('wp_head', [__CLASS__, 'google_tag'], 1);
		add_action('init', [__CLASS__, 'google_file'], 0);
		add_action('admin_menu', [__CLASS__, 'menu']);
		add_action('admin_init', [__CLASS__, 'register']);
		add_action('admin_post_bkt_revops_test', [__CLASS__, 'send_test']);
		add_action(self::CRON, [__CLASS__, 'retry']);
		// formulários próprios do tema (sem plugin de formulário): lê o envio do visitante e manda ao final da página
		add_action('init', [__CLASS__, 'capture_theme_post'], 1);
		// Contact Form 7
		add_action('wpcf7_before_send_mail', function ($form, &$abort = null, $submission = null) {
			$sub = $submission ?: (class_exists('WPCF7_Submission') ? WPCF7_Submission::get_instance() : null);
			if (!$sub) return;
			$data = $sub->get_posted_data();
			self::dispatch('cf7', (string) $form->id(), $form->title(), is_array($data) ? $data : []);
		}, 20, 3);
		// Elementor Pro
		add_action('elementor_pro/forms/new_record', function ($record) {
			$fields = [];
			foreach ((array) $record->get('fields') as $id => $f) {
				$key = !empty($f['title']) ? $f['title'] : $id;
				$fields[$key] = $f['value'] ?? '';
			}
			self::dispatch('elementor', (string) $record->get_form_settings('id'), (string) $record->get_form_settings('form_name'), $fields);
		}, 20, 1);
		// WPForms
		add_action('wpforms_process_complete', function ($fields, $entry, $form_data) {
			$out = [];
			foreach ((array) $fields as $f) $out[$f['name'] ?? ('campo_' . ($f['id'] ?? ''))] = $f['value'] ?? '';
			self::dispatch('wpforms', (string) ($form_data['id'] ?? ''), (string) ($form_data['settings']['form_title'] ?? ''), $out);
		}, 20, 3);
		// Gravity Forms
		add_action('gform_after_submission', function ($entry, $form) {
			$out = [];
			foreach ((array) ($form['fields'] ?? []) as $field) {
				$label = is_object($field) ? $field->label : ($field['label'] ?? '');
				$id = is_object($field) ? $field->id : ($field['id'] ?? '');
				$value = function_exists('rgar') ? rgar($entry, (string) $id) : ($entry[$id] ?? '');
				if ($value === '' && is_object($field) && !empty($field->inputs)) {
					$parts = [];
					foreach ($field->inputs as $in) { $v = rgar($entry, (string) $in['id']); if ($v !== '') $parts[] = $v; }
					$value = implode(' ', $parts);
				}
				$out[$label ?: ('campo_' . $id)] = $value;
			}
			self::dispatch('gravity', (string) ($form['id'] ?? ''), (string) ($form['title'] ?? ''), $out);
		}, 20, 2);
	}

	/** Prova para o Google que a conta do RevOps pode ler o Search Console deste site. O código é público. */
	public static function google_tag() {
		$code = self::google_parts(self::opts()['google'])['code'];
		if ($code) echo '<meta name="google-site-verification" content="' . esc_attr($code) . '" />' . "\n";
	}

	/** Segundo caminho aceito pelo Google: o endereço /google….html, sem cache e sem criar arquivo no servidor. */
	public static function google_file() {
		$file = self::google_parts(self::opts()['google'])['file'];
		$path = wp_parse_url((string) ($_SERVER['REQUEST_URI'] ?? ''), PHP_URL_PATH);
		if (!$file || $path !== rtrim((string) wp_parse_url(home_url('/'), PHP_URL_PATH), '/') . '/' . $file) return;
		if (!defined('DONOTCACHEPAGE')) define('DONOTCACHEPAGE', true);
		nocache_headers();
		status_header(200);
		header('Content-Type: text/html; charset=utf-8');
		echo 'google-site-verification: ' . esc_html($file);
		exit;
	}

	/** O campo aceita o código, a marcação completa ou o código seguido do nome do arquivo. */
	private static function google_parts($v) {
		$v = is_string($v) ? trim($v) : '';
		if (preg_match('/content=["\']([^"\']+)["\']/', $v, $m)) $v = $m[1];
		$out = ['code' => '', 'file' => '', 'ok' => true];
		foreach (preg_split('/\s+/', $v, -1, PREG_SPLIT_NO_EMPTY) as $p) {
			if (!$out['file'] && preg_match('/^google[a-z0-9]{8,64}\.html$/', $p)) $out['file'] = $p;
			elseif (!$out['code'] && preg_match('/^[A-Za-z0-9_-]{10,120}$/', $p)) $out['code'] = $p;
			else $out['ok'] = false;
		}
		return $out;
	}

	/* ---------------------------------------------------------------- formulário do tema */

	/**
	 * Envio de formulário que não é de plugin conhecido (ex.: "Fale conosco" do tema da BKT): POST do visitante
	 * na própria página, em admin-ajax.php, admin-post.php ou numa rota REST do tema, com e-mail ou telefone.
	 * Só vai ao CRM se o formulário for marcado na lista (aparece lá depois do primeiro envio).
	 */
	public static function capture_theme_post() {
		if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST' || (defined('DOING_CRON') && DOING_CRON) || (defined('WP_CLI') && WP_CLI)) return;
		$uri = (string) ($_SERVER['REQUEST_URI'] ?? '');
		if (preg_match('#wp-login\.php|xmlrpc\.php|wp-cron\.php#', $uri)) return;
		$ajax = function_exists('wp_doing_ajax') && wp_doing_ajax();
		$adminPost = strpos($uri, 'admin-post.php') !== false;
		$rest = strpos($uri, '/wp-json/') !== false || isset($_GET['rest_route']);
		if (is_admin() && !$ajax && !$adminPost) return;
		if (function_exists('current_user_can') && current_user_can('edit_posts')) return; // envios da equipe no painel
		$data = wp_unslash($_POST);
		if (!$data && $rest) {
			$json = json_decode((string) file_get_contents('php://input'), true);
			if (is_array($json)) $data = $json;
		}
		if (!is_array($data) || !$data) return;
		// plugins que já têm captura própria (evita mandar duas vezes)
		$action = (string) ($data['action'] ?? '');
		if (isset($data['_wpcf7']) || isset($data['gform_submit']) || isset($data['wpforms']) || in_array($action, ['elementor_pro_forms_send_form', 'wpforms_submit'], true) || strpos($uri, 'contact-form-7') !== false || strpos($action, 'heartbeat') !== false) return;
		// achata um nível (ex.: fields[nome]) e exige e-mail ou telefone de verdade
		$flat = [];
		foreach ($data as $k => $v) {
			if (is_array($v)) { foreach ($v as $k2 => $v2) if (is_scalar($v2)) $flat[is_int($k2) ? $k : $k2] = (string) $v2; }
			elseif (is_scalar($v)) $flat[$k] = (string) $v;
		}
		$hasContact = false;
		foreach ($flat as $k => $v) {
			if (is_email(trim($v)) || (preg_match('/fone|tel|whats|celular|phone/i', $k) && strlen(preg_replace('/\D/', '', $v)) >= 8)) $hasContact = true;
			// armadilha anti-robô (campo escondido "não preencha") preenchida: é spam
			if (preg_match('/honeypot|hp_|_hp|nao[-_ ]?preench|dont[-_ ]?fill|^website$|^url$|^fax$/i', (string) $k) && trim($v) !== '') return;
		}
		if (!$hasContact) return;
		$id = $action !== '' ? 'ajax-' . $action : ($rest ? 'rest-' . trim(preg_replace('#^.*?/wp-json/#', '', strtok($uri, '?')), '/') : 'pagina-' . trim(strtok($uri, '?'), '/'));
		$id = substr(trim(preg_replace('/[^A-Za-z0-9_-]+/', '-', $id), '-'), 0, 64) ?: 'pagina';
		$title = $action !== '' ? 'Formulário do tema (' . $action . ')' : 'Formulário do tema (' . (trim(strtok($uri, '?'), '/') ?: 'início') . ')';
		$skip = ['action', 'nonce', '_wpnonce', '_wp_http_referer', 'security', 'g-recaptcha-response', 'cf-turnstile-response', 'redirect', 'redirect_to'];
		foreach ($skip as $k) unset($flat[$k]);
		// manda depois de responder ao visitante (não atrasa o "Mensagem enviada!")
		add_action('shutdown', function () use ($id, $title, $flat) {
			if (function_exists('fastcgi_finish_request')) fastcgi_finish_request();
			self::dispatch('tema', $id, $title, $flat);
		});
	}

	/* ---------------------------------------------------------------- configuração */

	public static function opts() {
		return wp_parse_args(get_option(self::OPT, []), ['url' => '', 'mode' => 'marcados', 'selected' => [], 'map' => [], 'enabled' => '1', 'news_url' => '', 'news' => [], 'google' => '']);
	}

	public static function menu() {
		add_options_page('BKT RevOps Forms', 'BKT RevOps Forms', 'manage_options', 'bkt-revops-forms', [__CLASS__, 'page']);
	}

	public static function register() {
		register_setting('bkt_revops_forms', self::OPT, ['sanitize_callback' => function ($in) {
			$cur = self::opts();
			$url = trim((string) ($in['url'] ?? ''));
			// campo vazio mantém o endereço já salvo (ele não é exibido de novo, por ser secreto)
			if ($url === '') $url = $cur['url'];
			elseif (!preg_match('#^https://[^\s]+/api/v1/hooks/site/[A-Za-z0-9_-]{20,64}$#', $url)) {
				add_settings_error(self::OPT, 'url', 'Endereço inválido. Copie o "Endereço de recebimento" do RevOps (Configurações → Integrações → Site). Ele começa com https:// e termina em /api/v1/hooks/site/…');
				$url = $cur['url'];
			}
			$news = trim((string) ($in['news_url'] ?? ''));
			if ($news === '') $news = $cur['news_url'];
			elseif (!preg_match('#^https://[^\s]+/api/v1/hooks/news/site/[A-Za-z0-9_-]{32}$#', $news)) {
				add_settings_error(self::OPT, 'news_url', 'Endereço da newsletter inválido. Copie o "Endereço para o site" em Marketing → Canais → Newsletter → Configurar.');
				$news = $cur['news_url'];
			}
			$parts = self::google_parts($in['google'] ?? '');
			$google = trim($parts['code'] . ' ' . $parts['file']);
			if (!$parts['ok']) {
				add_settings_error(self::OPT, 'google', 'Código do Google inválido. Copie o código em Marketing → Inteligência Digital → SEO → Liberar acesso.');
				$google = $cur['google'];
			}
			return [
				'google' => $google,
				'news_url' => esc_url_raw($news),
				'news' => array_values(array_filter(array_map('sanitize_text_field', (array) ($in['news'] ?? [])), function ($k) { return (bool) preg_match('/^(tema|cf7|elementor|wpforms|gravity):[A-Za-z0-9_-]{1,64}$/', $k); })),
				'url' => esc_url_raw($url),
				'mode' => ($in['mode'] ?? '') === 'todos' ? 'todos' : 'marcados',
				'selected' => array_values(array_filter(array_map('sanitize_text_field', (array) ($in['selected'] ?? [])), function ($k) { return (bool) preg_match('/^(tema|cf7|elementor|wpforms|gravity):[A-Za-z0-9_-]{1,64}$/', $k); })),
				'map' => self::clean_map($in['map'] ?? []),
				'enabled' => empty($in['enabled']) ? '0' : '1',
			];
		}]);
	}

	public static function page() {
		if (!current_user_can('manage_options')) return;
		$o = self::opts();
		$log = array_reverse((array) get_option(self::LOG, []));
		$queue = (array) get_option(self::QUEUE, []);
		$masked = $o['url'] ? preg_replace('#(/site/)(.{4}).+$#', '$1$2••••••', $o['url']) : '';
		?>
		<div class="wrap">
			<h1>BKT RevOps Forms</h1>
			<p>Cada formulário de contato enviado no site vai para o CRM BKT RevOps. Onde o contato entra (lead ou etapa do funil) e quem é o responsável são escolhidos no RevOps, em <strong>Configurações → Integrações → Site</strong>.</p>
			<?php settings_errors(self::OPT); ?>
			<?php if (isset($_GET['bkt_test'])) : ?>
				<div class="notice notice-<?php echo $_GET['bkt_test'] === 'ok' ? 'success' : 'error'; ?>"><p><?php echo $_GET['bkt_test'] === 'ok' ? 'Contato de teste enviado. Confira no RevOps.' : 'O teste falhou. Veja o registro abaixo.'; ?></p></div>
			<?php endif; ?>
			<form method="post" action="options.php">
				<?php settings_fields('bkt_revops_forms'); ?>
				<table class="form-table" role="presentation">
					<tr><th scope="row"><label for="bkt-url">Endereço de recebimento do RevOps</label></th>
						<td><input id="bkt-url" name="<?php echo self::OPT; ?>[url]" type="url" class="large-text" placeholder="<?php echo esc_attr($masked ?: 'https://revops.../api/v1/hooks/site/...'); ?>" autocomplete="off">
						<p class="description"><?php echo $o['url'] ? 'Guardado: ' . esc_html($masked) . '. Deixe em branco para manter; cole outro para trocar.' : 'Cole o endereço copiado do RevOps.'; ?> O endereço é secreto: fica só no servidor do site, nunca na página.</p></td></tr>
					<tr><th scope="row"><label for="bkt-news">Endereço da newsletter (opcional)</label></th>
						<td><input id="bkt-news" name="<?php echo self::OPT; ?>[news_url]" type="url" class="large-text" placeholder="<?php echo esc_attr($o['news_url'] ? preg_replace('#(/site/)(.{4}).+$#', '$1$2••••••', $o['news_url']) : 'https://revops.../api/v1/hooks/news/site/...'); ?>" autocomplete="off">
						<p class="description">Copie em Marketing → Canais → Newsletter → Configurar. O formulário marcado como Newsletter vai só para a lista da newsletter, nunca para o CRM.</p></td></tr>
					<tr><th scope="row"><label for="bkt-google">Código do Google (opcional)</label></th>
						<td><input id="bkt-google" name="<?php echo self::OPT; ?>[google]" type="text" class="large-text" value="<?php echo esc_attr($o['google']); ?>" autocomplete="off">
						<p class="description">Libera o Search Console para o RevOps. Copie em Marketing → Inteligência Digital → SEO → Liberar acesso. Mantenha o código aqui: se ele sair do site, o acesso cai.</p></td></tr>
					<tr><th scope="row">Quais formulários vão para o CRM</th>
						<td>
							<fieldset>
								<label><input type="radio" name="<?php echo self::OPT; ?>[mode]" value="marcados" <?php checked($o['mode'], 'marcados'); ?>> Só os marcados abaixo</label><br>
								<label><input type="radio" name="<?php echo self::OPT; ?>[mode]" value="todos" <?php checked($o['mode'], 'todos'); ?>> Todos os formulários do site</label>
							</fieldset>
							<?php $forms = self::detected(); ?>
							<?php if (!$forms) : ?>
								<p class="description">Nenhum formulário encontrado ainda. Formulários do Elementor aparecem aqui depois do primeiro envio (faça um teste pelo site).</p>
							<?php else : ?>
								<table class="widefat striped" style="max-width:760px;margin-top:10px"><thead><tr><th style="width:40px">CRM</th><th style="width:70px">Newsletter</th><th>Formulário</th><th>Plugin</th><th>Onde está</th></tr></thead><tbody>
								<?php foreach ($forms as $key => $f) : ?>
									<tr><td><input type="checkbox" id="bkt-f-<?php echo esc_attr($key); ?>" name="<?php echo self::OPT; ?>[selected][]" value="<?php echo esc_attr($key); ?>" <?php checked(in_array($key, (array) $o['selected'], true)); ?>></td>
										<td><input type="checkbox" aria-label="Newsletter: <?php echo esc_attr($f['title']); ?>" name="<?php echo self::OPT; ?>[news][]" value="<?php echo esc_attr($key); ?>" <?php checked(in_array($key, (array) $o['news'], true)); ?>></td>
										<td><label for="bkt-f-<?php echo esc_attr($key); ?>"><strong><?php echo esc_html($f['title']); ?></strong></label></td>
										<td><?php echo esc_html(self::SOURCES[$f['source']] ?? $f['source']); ?></td>
										<td><?php echo $f['page'] ? '<a href="' . esc_url($f['page']) . '" target="_blank" rel="noopener">' . esc_html(wp_parse_url($f['page'], PHP_URL_PATH) ?: '/') . '</a>' : '—'; ?></td></tr>
								<?php endforeach; ?>
								</tbody></table>
								<p class="description">Marque os formulários de contato comercial. Os que ficarem desmarcados continuam funcionando normalmente no site (e-mail etc.), só não vão para o CRM.</p>
							<?php endif; ?>
						</td></tr>
					<tr><th scope="row">De → Para dos campos</th>
						<td><?php self::mapping_ui($o, $forms); ?></td></tr>
					<tr><th scope="row">Envio</th>
						<td><label><input name="<?php echo self::OPT; ?>[enabled]" type="checkbox" value="1" <?php checked($o['enabled'], '1'); ?>> Ligado</label></td></tr>
				</table>
				<?php submit_button('Salvar'); ?>
			</form>
			<form method="post" action="<?php echo esc_url(admin_url('admin-post.php')); ?>">
				<input type="hidden" name="action" value="bkt_revops_test">
				<?php wp_nonce_field('bkt_revops_test'); ?>
				<?php submit_button('Enviar contato de teste', 'secondary', 'submit', false, $o['url'] ? [] : ['disabled' => 'disabled']); ?>
			</form>
			<h2>Últimos envios</h2>
			<?php if ($queue) : ?><p><strong><?php echo count($queue); ?></strong> envio(s) aguardando nova tentativa (o site tenta de novo a cada hora).</p><?php endif; ?>
			<table class="widefat striped"><thead><tr><th>Quando</th><th>Formulário</th><th>Resultado</th></tr></thead><tbody>
			<?php if (!$log) : ?><tr><td colspan="3">Nenhum envio ainda.</td></tr><?php endif; ?>
			<?php foreach (array_slice($log, 0, 20) as $l) : ?>
				<tr><td><?php echo esc_html(wp_date('d/m/Y H:i', (int) $l['at'])); ?></td><td><?php echo esc_html($l['form']); ?></td><td><?php echo esc_html($l['result']); ?></td></tr>
			<?php endforeach; ?>
			</tbody></table>
		</div>
		<?php
	}

	/** De → Para: formulário → (md5 do campo) → campo do CRM. Só guarda o que difere do automático. */
	private static function clean_map($in) {
		$out = [];
		foreach ((array) $in as $form => $fields) {
			if (!preg_match('/^(tema|cf7|elementor|wpforms|gravity):[A-Za-z0-9_-]{1,64}$/', (string) $form)) continue;
			foreach ((array) $fields as $h => $to) {
				if (preg_match('/^[a-f0-9]{32}$/', (string) $h) && isset(self::TARGETS[$to])) $out[$form][$h] = $to;
			}
		}
		return $out;
	}

	/** Para onde o campo vai: escolha do De → Para, senão o reconhecimento automático pelo rótulo. */
	private static function target($form, $field, array $map) {
		$chosen = $map[$form][md5((string) $field)] ?? '';
		if ($chosen) return $chosen;
		$auto = self::canonical($field);
		return isset(self::TARGETS[$auto]) ? $auto : 'notas';
	}

	/** Campos de cada formulário: pelo cadastro do plugin de formulário e pelos envios já vistos. */
	private static function fields_of($key, array $f) {
		$fields = [];
		list($source, $id) = array_pad(explode(':', $key, 2), 2, '');
		if ($source === 'cf7' && class_exists('WPCF7_ContactForm') && ($cf = WPCF7_ContactForm::get_instance((int) $id))) {
			foreach ($cf->scan_form_tags() as $t) if (!empty($t->name) && !in_array($t->basetype, ['submit', 'acceptance', 'quiz', 'captchac', 'captchar', 'hidden'], true)) $fields[] = $t->name;
		}
		if ($source === 'wpforms' && function_exists('wpforms_decode') && ($post = get_post((int) $id))) {
			$data = wpforms_decode($post->post_content);
			foreach ((array) ($data['fields'] ?? []) as $fd) if (!empty($fd['label']) && !in_array($fd['type'] ?? '', ['divider', 'html', 'pagebreak', 'captcha'], true)) $fields[] = $fd['label'];
		}
		if ($source === 'gravity' && class_exists('GFAPI') && ($gf = GFAPI::get_form((int) $id))) {
			foreach ((array) $gf['fields'] as $fd) { $l = is_object($fd) ? $fd->label : ($fd['label'] ?? ''); if ($l !== '') $fields[] = $l; }
		}
		foreach ((array) ($f['fields'] ?? []) as $l) $fields[] = $l;
		return array_values(array_unique(array_filter($fields, function ($l) { return strpos((string) $l, '_') !== 0; })));
	}

	private static function mapping_ui(array $o, array $forms) {
		$show = [];
		foreach ($forms as $key => $f) if ($o['mode'] === 'todos' || in_array($key, (array) $o['selected'], true)) $show[$key] = $f;
		if (!$show) { echo '<p class="description">Marque um formulário acima e salve: os campos dele aparecem aqui.</p>'; return; }
		echo '<p class="description" style="margin-bottom:8px">Para cada campo do formulário, escolha onde ele entra no CRM. <strong>Automático</strong> reconhece pelo rótulo e mostra o que vai acontecer. Campos que não forem para um campo do CRM ficam nas anotações do contato.</p>';
		foreach ($show as $key => $f) {
			$fields = self::fields_of($key, $f);
			echo '<details open style="margin:0 0 12px;max-width:760px"><summary style="cursor:pointer;font-weight:600;padding:6px 0">' . esc_html($f['title']) . ' <span style="font-weight:400;color:#646970">· ' . esc_html(self::SOURCES[$f['source']] ?? $f['source']) . '</span></summary>';
			if (!$fields) { echo '<p class="description">Os campos deste formulário aparecem depois do primeiro envio pelo site.</p></details>'; continue; }
			echo '<table class="widefat striped"><thead><tr><th>Campo do formulário</th><th style="width:300px">Vai para, no CRM</th></tr></thead><tbody>';
			foreach ($fields as $field) {
				$h = md5((string) $field);
				$cur = $o['map'][$key][$h] ?? '';
				$auto = self::target($key, $field, []);
				$id = 'bkt-m-' . esc_attr(substr(md5($key . $h), 0, 12));
				echo '<tr><td><label for="' . $id . '">' . esc_html($field) . '</label></td><td><select id="' . $id . '" name="' . self::OPT . '[map][' . esc_attr($key) . '][' . $h . ']">';
				echo '<option value="">Automático → ' . esc_html(self::TARGETS[$auto]) . '</option>';
				foreach (self::TARGETS as $v => $l) echo '<option value="' . esc_attr($v) . '"' . selected($cur, $v, false) . '>' . esc_html($l) . '</option>';
				echo '</select></td></tr>';
			}
			echo '</tbody></table></details>';
		}
	}

	/** Formulário que chegou a ser enviado no site (é assim que os do Elementor aparecem na lista). */
	private static function seen($key, $source, $title, array $fields = []) {
		$seen = (array) get_option(self::SEEN, []);
		$page = wp_get_referer();
		$known = (array) ($seen[$key]['fields'] ?? []);
		foreach ($fields as $l) if (strpos((string) $l, '_') !== 0 && !in_array($l, $known, true)) $known[] = (string) $l;
		$seen[$key] = ['source' => $source, 'title' => $title ?: (self::SOURCES[$source] ?? $source), 'page' => $page ? esc_url_raw($page) : ($seen[$key]['page'] ?? ''), 'fields' => array_slice($known, 0, 40)];
		update_option(self::SEEN, array_slice($seen, -100, null, true), false);
	}

	/** Formulários do site: os cadastrados nos plugins e os já vistos em envios. */
	public static function detected() {
		$list = [];
		if (class_exists('WPCF7_ContactForm')) foreach (WPCF7_ContactForm::find(['posts_per_page' => 200]) as $f) $list['cf7:' . $f->id()] = ['source' => 'cf7', 'title' => $f->title(), 'page' => ''];
		if (function_exists('wpforms') && wpforms()->form) foreach ((array) wpforms()->form->get('', ['posts_per_page' => 200]) as $f) $list['wpforms:' . $f->ID] = ['source' => 'wpforms', 'title' => $f->post_title, 'page' => ''];
		if (class_exists('GFAPI')) foreach ((array) GFAPI::get_forms() as $f) $list['gravity:' . $f['id']] = ['source' => 'gravity', 'title' => $f['title'], 'page' => ''];
		foreach ((array) get_option(self::SEEN, []) as $k => $f) $list[$k] = isset($list[$k]) ? array_merge($list[$k], ['page' => $f['page'] ?: $list[$k]['page']]) : $f;
		uasort($list, function ($a, $b) { return strcasecmp($a['title'], $b['title']); });
		return $list;
	}

	public static function send_test() {
		if (!current_user_can('manage_options') || !check_admin_referer('bkt_revops_test')) wp_die('Sem permissão.');
		$n = wp_date('dmHis');
		$ok = self::post(['nome' => 'Contato de teste do site ' . $n, 'email' => 'teste.site+' . $n . '@exemplo.com', 'telefone' => '(79) 9' . substr($n, -8), 'empresa' => 'Teste do site ' . $n, 'mensagem' => 'Teste da integração BKT RevOps Forms. Pode descartar.', 'formulario' => 'Teste (plugin)', 'pagina' => home_url('/')], 'Teste');
		wp_safe_redirect(add_query_arg('bkt_test', $ok ? 'ok' : 'erro', admin_url('options-general.php?page=bkt-revops-forms')));
		exit;
	}

	/* ---------------------------------------------------------------- envio */

	/** Guarda as UTMs da visita (30 dias) para saber de onde veio o contato. */
	public static function remember_utm() {
		if (is_admin() || headers_sent()) return;
		$utm = [];
		foreach (['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid'] as $k) {
			if (!empty($_GET[$k])) $utm[$k] = substr(sanitize_text_field(wp_unslash($_GET[$k])), 0, 120);
		}
		if ($utm) setcookie('bkt_utm', wp_json_encode($utm), time() + 30 * DAY_IN_SECONDS, COOKIEPATH ?: '/', COOKIE_DOMAIN, is_ssl(), true);
	}

	/** Chave do campo → nome que o RevOps entende (nome, email, telefone, empresa, cnpj, cidade, mensagem, interesse). */
	private static function canonical($label) {
		$k = sanitize_title(remove_accents((string) $label));
		$map = [
			'cnpj' => 'cnpj', 'cpf' => 'cnpj', 'assunto' => 'assunto', 'subject' => 'assunto', 'setor' => 'setor', 'natureza' => 'setor',
			'empresa' => 'empresa', 'institui' => 'empresa', 'razao' => 'empresa', 'company' => 'empresa', 'organizacao' => 'empresa', 'orgao' => 'empresa',
			'mail' => 'email',
			'whats' => 'telefone', 'celular' => 'telefone', 'fone' => 'telefone', 'phone' => 'telefone', 'tel' => 'telefone',
			'cidade' => 'cidade', 'municipio' => 'cidade', 'city' => 'cidade',
			'mensagem' => 'mensagem', 'message' => 'mensagem', 'coment' => 'mensagem', 'duvida' => 'mensagem', 'descricao' => 'mensagem', 'ajud' => 'mensagem', 'observ' => 'mensagem', 'necessidade' => 'mensagem',
			'interesse' => 'interesse', 'servico' => 'interesse', 'solucao' => 'interesse', 'produto' => 'interesse',
			'nome' => 'nome', 'name' => 'nome',
		];
		foreach ($map as $needle => $to) if (strpos($k, $needle) !== false) return $to;
		return $k;
	}

	public static function dispatch($source, $form_id, $form_title, array $raw) {
		$o = self::opts();
		$key = $source . ':' . preg_replace('/[^A-Za-z0-9_-]/', '', (string) $form_id);
		$label = $form_title ?: (self::SOURCES[$source] ?? $source);
		self::seen($key, $source, $form_title, array_map('strval', array_keys($raw)));
		// todo envio aparece no registro, inclusive os que não vão ao CRM (e o motivo)
		if ($o['enabled'] !== '1') { self::log($label, 'Não enviado: envio desligado no plugin'); return; }
		if (in_array($key, (array) $o['news'], true)) { self::to_news($raw, $label, $o); return; }
		if (!$o['url']) { self::log($label, 'Não enviado: endereço do RevOps não configurado'); return; }
		if ($o['mode'] !== 'todos' && !in_array($key, (array) $o['selected'], true)) { self::log($label, 'Não enviado: formulário não está marcado para o CRM'); return; }
		$payload = [];
		$map = (array) ($o['map'] ?? []);
		foreach ($raw as $field => $value) {
			if (strpos((string) $field, '_') === 0) continue; // campos internos dos plugins (_wpcf7, _wpnonce…)
			if (is_array($value)) $value = implode(', ', array_filter(array_map('strval', $value)));
			$value = trim(wp_strip_all_tags((string) $value));
			if ($value === '' || preg_match('/(senha|password|cartao|card)/i', (string) $field)) continue;
			if (preg_match('/(consent|aceit|lgpd|privacidade|concord|termos)/i', remove_accents((string) $field))) continue; // caixinha de consentimento
			$to = self::target($key, $field, $map);
			if ($to === 'ignorar') continue;
			// anotações: o campo vai com o próprio rótulo, para quem ler no CRM entender
			$dest = $to === 'notas' ? substr(sanitize_text_field((string) $field), 0, 60) : $to;
			if (isset($payload[$dest])) { if (in_array($dest, ['nome', 'mensagem'], true)) $payload[$dest] .= ' ' . $value; continue; }
			$payload[$dest] = substr($value, 0, 2000);
		}
		if (empty($payload['nome']) && empty($payload['email']) && empty($payload['telefone'])) { self::log($label, 'Não enviado: o plugin não achou nome, e-mail nem telefone nos campos'); return; }
		// sem campo reconhecido como mensagem: o texto mais longo de um campo desconhecido faz esse papel
		if (empty($payload['mensagem']) && empty($map[$key])) {
			$known = ['nome', 'email', 'telefone', 'empresa', 'cnpj', 'cidade', 'interesse', 'setor'];
			$best = null;
			foreach ($payload as $k => $v) if (!in_array($k, $known, true) && strlen($v) >= 20 && ($best === null || strlen($v) > strlen($payload[$best]))) $best = $k;
			if ($best !== null) { $payload['mensagem'] = $payload[$best]; unset($payload[$best]); }
		}
		$payload['formulario'] = $form_title ?: ($source . ' #' . $form_id);
		$ref = wp_get_referer();
		if ($ref) $payload['pagina'] = esc_url_raw($ref);
		if (!empty($_COOKIE['bkt_utm'])) {
			$utm = json_decode(wp_unslash($_COOKIE['bkt_utm']), true);
			if (is_array($utm)) foreach ($utm as $k => $v) if (preg_match('/^(utm_[a-z]+|gclid|fbclid)$/', $k)) $payload[$k] = substr(sanitize_text_field($v), 0, 120);
		}
		self::post($payload, $payload['formulario']);
	}

	/** Inscrição na newsletter: só nome, e-mail e empresa. Nunca vira lead. */
	private static function to_news(array $raw, $label, array $o) {
		if (!$o['news_url']) { self::log($label, 'Não enviado: endereço da newsletter não configurado'); return; }
		$data = [];
		foreach ($raw as $field => $value) {
			$value = trim(wp_strip_all_tags(is_array($value) ? implode(' ', array_map('strval', $value)) : (string) $value));
			if (is_email($value)) { $data['email'] = $value; continue; }
			$to = self::canonical($field);
			if (in_array($to, ['nome', 'empresa'], true) && $value !== '' && empty($data[$to])) $data[$to] = substr($value, 0, 120);
		}
		if (empty($data['email'])) { self::log($label, 'Não enviado: o plugin não achou o e-mail'); return; }
		$ref = wp_get_referer();
		if ($ref) $data['pagina'] = substr(esc_url_raw($ref), 0, 500);
		self::post($data, $label, false, $o['news_url']);
	}

	/** Envia ao RevOps; se o CRM não responder, guarda e tenta de novo pelo agendador do WordPress. */
	private static function post(array $payload, $label, $queued = false, $url = '') {
		$o = self::opts();
		$url = $url ?: $o['url'];
		if (!$url) return false;
		$res = wp_remote_post($url, [
			'timeout' => 8,
			'headers' => ['Content-Type' => 'application/json', 'Origin' => home_url()],
			'body' => wp_json_encode($payload),
			'data_format' => 'body',
		]);
		$code = is_wp_error($res) ? 0 : (int) wp_remote_retrieve_response_code($res);
		$body = is_wp_error($res) ? [] : (array) json_decode(wp_remote_retrieve_body($res), true);
		$labels = ['oportunidade_criada' => 'Oportunidade criada', 'lead_criado' => 'Lead criado', 'duplicado' => 'Já existia (interação registrada)', 'desligada' => 'Integração desligada no RevOps', 'recebido' => 'Inscrição na newsletter recebida'];
		if ($code >= 200 && $code < 300) {
			self::log($label, $labels[$body['status'] ?? ''] ?? 'Recebido');
			return true;
		}
		if ($code === 422) { self::log($label, 'Recusado: faltou nome, telefone ou e-mail'); return false; }
		if ($code === 404) { self::log($label, 'Endereço não reconhecido pelo RevOps (foi trocado?)'); return false; }
		self::log($label, $queued ? 'Falhou de novo; nova tentativa mais tarde' : ('CRM indisponível (' . ($code ?: (is_wp_error($res) ? $res->get_error_message() : 'sem resposta')) . '); nova tentativa em 1 hora'));
		if (!$queued) self::enqueue($payload, $label, $url === $o['news_url'] ? 'news' : 'crm');
		return false;
	}

	private static function enqueue(array $payload, $label, $to = 'crm') {
		$q = (array) get_option(self::QUEUE, []);
		$q[] = ['payload' => $payload, 'label' => $label, 'tries' => 0, 'to' => $to];
		update_option(self::QUEUE, array_slice($q, -200), false);
		if (!wp_next_scheduled(self::CRON)) wp_schedule_event(time() + HOUR_IN_SECONDS, 'hourly', self::CRON);
	}

	public static function retry() {
		$q = (array) get_option(self::QUEUE, []);
		$keep = [];
		$o = self::opts();
		foreach ($q as $item) {
			$news = ($item['to'] ?? 'crm') === 'news';
			if ($news && !$o['news_url']) { self::log($item['label'], 'Descartado: endereço da newsletter removido'); continue; }
			if (self::post($item['payload'], $item['label'], true, $news ? $o['news_url'] : '')) continue;
			$item['tries'] = (int) $item['tries'] + 1;
			if ($item['tries'] < 24) $keep[] = $item; else self::log($item['label'], 'Descartado após 24 tentativas');
		}
		update_option(self::QUEUE, $keep, false);
		if (!$keep) wp_clear_scheduled_hook(self::CRON);
	}

	private static function log($form, $result) {
		$log = (array) get_option(self::LOG, []);
		$log[] = ['at' => time(), 'form' => (string) $form, 'result' => (string) $result];
		update_option(self::LOG, array_slice($log, -50), false);
	}
}

BKT_RevOps_Forms::init();
register_deactivation_hook(__FILE__, function () { wp_clear_scheduled_hook(BKT_RevOps_Forms::CRON); });
