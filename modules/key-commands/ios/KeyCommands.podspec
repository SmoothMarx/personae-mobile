Pod::Spec.new do |s|
  s.name           = 'KeyCommands'
  s.version        = '0.1.0'
  s.summary        = 'Personae: UIKeyCommand for hardware ctrl+Return.'
  s.description    = 'Adds a ctrl+Return key command to the key window so the composer can tell the newline shortcut from plain Return.'
  s.author         = 'Personae'
  s.homepage       = 'https://github.com/SmoothMarx/personae-mobile'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
