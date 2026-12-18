<#import "treeseed-page.ftl" as theme>
<#import "field.ftl" as field>
<#import "buttons.ftl" as buttons>

<#assign attempted = auth.attemptedUsername!''>
<@theme.page title="Reset your password" intro="Enter the email address you use with TreeSeed." displayMessage=!messagesPerField.existsError("username")>
  <form id="kc-reset-password-form" class="${properties.kcFormClass!}" action="${url.loginAction}" method="post">
    <@field.input name="username" label="Email address" autocomplete="email" value=attempted?contains('@')?then(attempted, '')
      required=true autofocus=messagesPerField.existsError("username") />
    <@buttons.actionGroup>
      <@buttons.button id="kc-form-buttons" label="treeseedSendResetLink" />
    </@buttons.actionGroup>
  </form>
</@theme.page>
