<#import "template.ftl" as layout>
<#assign organization = realm.displayName!"TreeSeed">
<#assign signIn = properties.treeseedOrigin + "/auth/sign-in">

<#macro page title intro="" displayMessage=true mailIcon=false>
  <@layout.registrationLayout displayMessage=displayMessage; section>
    <#if section == "header">
      <#if mailIcon><span class="treeseed-mail" aria-hidden="true">✉</span></#if>
      ${title}
    <#elseif section == "form">
      <div class="treeseed-provider">
        <div class="treeseed-masthead">
          <a class="treeseed-provider-name" href="${properties.treeseedOrigin}/">
            <span class="seed-mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
            ${organization}
          </a>
          <a href="${signIn}">Back to sign in</a>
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
