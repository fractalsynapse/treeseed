<#import "treeseed-page.ftl" as theme>
<#import "field.ftl" as field>
<#import "buttons.ftl" as buttons>
<#import "passkeys.ftl" as passkeys>

<#assign resetSent = message?has_content && message.type == "success" && message.summary == msg("emailSentMessage")>
<#assign expired = message?has_content && message.summary == msg("expiredActionTokenSessionExistsMessage")>
<#if resetSent>
  <@theme.page title="Check your email" intro="If the address matches a TreeSeed account, we’ll send a password reset link." displayMessage=false mailIcon=true>
    <@theme.action href=url.loginRestartFlowUrl label="Back to sign in" arrow=false />
    <p class="treeseed-help">If the email doesn’t arrive, check spam or
      <a href="${url.loginResetCredentialsUrl}">try entering your address again</a>.
    </p>
  </@theme.page>
<#elseif expired>
  <@theme.expiredResetPage resetUrl=theme.signIn />
<#else>
  <#assign invalidCredentials = messagesPerField.existsError("username", "password")>
  <@theme.page title="Sign in to your TreeSeed account" intro="Use your TreeSeed account to open your publishing workspace." displayMessage=!invalidCredentials>
    <#if realm.password>
      <#if invalidCredentials>
        <p id="credential-error" class="treeseed-error" role="alert">${messagesPerField.getFirstError("username", "password")} Try again or reset your password.</p>
      </#if>
      <form id="kc-form-login" class="${properties.kcFormClass!}" action="${url.loginAction}" method="post" onsubmit="login.disabled = true; return true;"
        <#if invalidCredentials>aria-describedby="credential-error"</#if>>
        <#if !usernameHidden??>
          <#assign label = realm.loginWithEmailAllowed?then(realm.registrationEmailAsUsername?then(msg("email"), msg("usernameOrEmail")), msg("username"))>
          <@field.input name="username" label=label error="" value=login.username!'' autofocus=false
            autocomplete=(enableWebAuthnConditionalUI?has_content)?then("username webauthn", "username") />
        </#if>
        <@field.password name="password" label=msg("password") error="" autocomplete="current-password" autofocus=usernameHidden??>
          <#if realm.rememberMe && !usernameHidden??>
            <@field.checkbox name="rememberMe" label=msg("rememberMe") value=login.rememberMe?? />
          </#if>
        </@field.password>
        <#if realm.resetPasswordAllowed>
          <div class="treeseed-forgot-password"><a href="${url.loginResetCredentialsUrl}">${msg("doForgotPassword")}</a></div>
        </#if>
        <input type="hidden" name="credentialId" value="${auth.selectedCredential!''}" />
        <@buttons.button id="kc-login" name="login" label="treeseedProviderSignIn" />
      </form>
    </#if>
    <@passkeys.conditionalUIData />
  </@theme.page>
</#if>
