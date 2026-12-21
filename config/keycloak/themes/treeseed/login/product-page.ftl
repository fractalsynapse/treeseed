<#assign productName = "TreeSeed">
<#assign cssPrefix = "treeseed">
<#import "template.ftl" as layout>
<#assign organization = realm.displayName!"TreeSeed">
<#assign signIn = properties.treeseedOrigin + "/auth/sign-in">

<#assign useProductRecovery = true>
<#assign accountName = productName>
<#assign credentialErrorBeforeForm = true>
<#assign useProviderButton = true>
<#assign freshReset = signIn>
<#assign resetFromLogin = false>
<#assign signInTitle = "Sign in to your TreeSeed account">
<#assign signInIntro = "Use your TreeSeed account to open your publishing workspace.">
<#assign resetBackLabel = "">

<#macro page title intro="" backLabel="" displayMessage=true mailIcon=false>
  <@layout.registrationLayout displayMessage=displayMessage; section>
    <#if section == "header">
      <#if mailIcon><span class="treeseed-mail" aria-hidden="true">✉</span></#if>
      ${title}
    <#elseif section == "form">
      <div class="treeseed-provider">
        <div class="treeseed-masthead">
          <a class="treeseed-provider-name" href="${properties.treeseedOrigin}/">
            <img class="treeseed-logo" src="${url.resourcesPath}/img/logo.png" width="25" height="25" alt="">
            ${organization}
          </a>
          <a href="${signIn}">${backLabel?has_content?then(backLabel, "Back to sign in")}</a>
        </div>
        <#if intro?has_content><p class="treeseed-intro">${intro}</p></#if>
        <#nested>
      </div>
    </#if>
  </@layout.registrationLayout>
</#macro>

<#macro action href label arrow=true>
  <a class="pf-v5-c-button pf-m-primary treeseed-provider-action" href="${href}">
    ${label}<#if arrow><span aria-hidden="true"> →</span></#if>
  </a>
</#macro>

<#macro expiredResetPage resetUrl>
  <@page title="Reset link expired" intro="Start again from sign in to request a fresh link for your TreeSeed account." displayMessage=false>
    <@action href=resetUrl label="Return to sign in" />
  </@page>
</#macro>
