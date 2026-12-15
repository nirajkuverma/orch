<?php
/**
 * Plugin Name: Orc Chat
 * Description: Embeds the Orc AI chat widget. Configure the widget key and API base, then the widget loads site-wide, or place it with the [orc_chat] shortcode / block.
 * Version: 0.1.0
 * License: MIT
 *
 * Companion plugin for the AI Chat Orchestrator (spec §13.6). It only enqueues
 * the hosted widget bundle with data-* attributes; no chat logic lives here.
 */

if (!defined('ABSPATH')) {
    exit; // No direct access.
}

const ORC_CHAT_OPT = 'orc_chat_settings';

function orc_chat_defaults(): array
{
    return [
        'api_key'    => '',
        'base_url'   => '',
        'script_url' => '',
        'site_wide'  => '1',
    ];
}

function orc_chat_options(): array
{
    return wp_parse_args(get_option(ORC_CHAT_OPT, []), orc_chat_defaults());
}

/** Build the loader <script> tag with escaped data-* attributes. */
function orc_chat_script_tag(bool $auto): string
{
    $o = orc_chat_options();
    if (empty($o['api_key']) || empty($o['script_url'])) {
        return '';
    }
    return sprintf(
        '<script src="%s" async data-orc-key="%s" data-orc-base="%s" data-orc-auto="%s"></script>',
        esc_url($o['script_url']),
        esc_attr($o['api_key']),
        esc_url($o['base_url']),
        $auto ? 'true' : 'false'
    );
}

/** Site-wide embed in the footer. */
add_action('wp_footer', function () {
    $o = orc_chat_options();
    if ($o['site_wide'] === '1') {
        echo orc_chat_script_tag(true); // phpcs:ignore WordPress.Security.EscapeOutput -- escaped above
    }
});

/** [orc_chat] shortcode: mounts one instance where placed. */
add_shortcode('orc_chat', function () {
    return orc_chat_script_tag(true);
});

/** Settings page. */
add_action('admin_menu', function () {
    add_options_page('Orc Chat', 'Orc Chat', 'manage_options', 'orc-chat', 'orc_chat_settings_page');
});

add_action('admin_init', function () {
    register_setting('orc_chat', ORC_CHAT_OPT, function ($input) {
        return [
            'api_key'    => sanitize_text_field($input['api_key'] ?? ''),
            'base_url'   => esc_url_raw($input['base_url'] ?? ''),
            'script_url' => esc_url_raw($input['script_url'] ?? ''),
            'site_wide'  => ($input['site_wide'] ?? '') === '1' ? '1' : '0',
        ];
    });
});

function orc_chat_settings_page(): void
{
    $o = orc_chat_options();
    ?>
    <div class="wrap">
        <h1>Orc Chat</h1>
        <form method="post" action="options.php">
            <?php settings_fields('orc_chat'); ?>
            <table class="form-table">
                <tr><th>Widget key</th><td><input type="text" name="orc_chat_settings[api_key]" value="<?php echo esc_attr($o['api_key']); ?>" class="regular-text"></td></tr>
                <tr><th>API base URL</th><td><input type="url" name="orc_chat_settings[base_url]" value="<?php echo esc_attr($o['base_url']); ?>" class="regular-text" placeholder="https://chat.example.com"></td></tr>
                <tr><th>Widget script URL</th><td><input type="url" name="orc_chat_settings[script_url]" value="<?php echo esc_attr($o['script_url']); ?>" class="regular-text" placeholder="https://cdn.example.com/widget/v1/orc-chat.js"></td></tr>
                <tr><th>Load site-wide</th><td><label><input type="checkbox" name="orc_chat_settings[site_wide]" value="1" <?php checked($o['site_wide'], '1'); ?>> Show on every page (otherwise use the [orc_chat] shortcode)</label></td></tr>
            </table>
            <?php submit_button(); ?>
        </form>
    </div>
    <?php
}
